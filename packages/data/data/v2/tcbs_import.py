"""Normalize, merge, and import locally cached TCBS financial ratios (V2b).

Reads per-ticker JSON dumps fetched via the ``tcbs`` MCP server
(``tcinvest-getFinancialRatioForBank`` / ``tcinvest-getFinancialRatioForNonBank``),
normalizes percentages to 0-100 numbers matching :mod:`data.v2.ratios`, merges
them with existing SSI rows (keeping SSI non-null values on overlapping
``annual`` rows and filling historical years, gaps, and all ``quarter`` Q1-Q4
rows from TCBS), recomputes ``v2_sector_statistics`` locally, and upserts the
results in batches with minimal Supabase egress.
"""

from __future__ import annotations

import json
import math
from collections.abc import Iterable, Mapping, Sequence
from datetime import date
from pathlib import Path
from typing import Literal

from sqlalchemy.orm import Session, sessionmaker

from data.db.base import session_scope
from data.v2.fundamentals import aggregate_sector_statistics
from data.v2.precompute_schemas import RatioRecord, SectorStatisticRecord
from data.v2.ratios import ratio_group_for, trim_ratios
from data.v2.store import V2Store

_QUARTER_END: dict[int, tuple[int, int]] = {
    1: (3, 31),
    2: (6, 30),
    3: (9, 30),
    4: (12, 31),
}

#: Mapping from (ratio_key -> (tcbs_field_name, multiply_by_100)) for non-banks.
_NON_BANK_MAP: dict[str, tuple[str, bool]] = {
    # Valuation
    "pe": ("priceToEarning", False),
    "pb": ("priceToBook", False),
    "evToEbitda": ("valueBeforeEbitda", False),
    "dividendYield": ("dividend", True),
    "eps": ("earningPerShare", False),
    "bvps": ("bookValuePerShare", False),
    # Profitability
    "grossProfitMargin": ("grossProfitMargin", True),
    "operatingProfitMargin": ("operatingProfitMargin", True),
    "netProfitMargin": ("postTaxMargin", True),
    "roe": ("roe", True),
    "roa": ("roa", True),
    "postTaxOnPreTax": ("postTaxOnPreTax", False),
    "preTaxOnEbit": ("preTaxOnEbit", False),
    # Growth
    "epsGrowth": ("epsChange", True),
    "bvpsGrowth": ("bookValuePerShareChange", True),
    "ebitdaPerShareGrowth": ("ebitdaOnStockChange", True),
    # Solvency
    "debtEquity": ("debtOnEquity", False),
    "debtAsset": ("debtOnAsset", False),
    "debtToEbitda": ("debtOnEbitda", False),
    "payableToEquity": ("payableOnEquity", False),
    "shortOnLongDebt": ("shortOnLongDebt", False),
    "interestCoverage": ("ebitOnInterest", False),
    "equityToAsset": ("equityOnTotalAsset", True),
    "assetToEquity": ("assetOnEquity", False),
    # Liquidity
    "currentRatio": ("currentPayment", False),
    "quickRatio": ("quickPayment", False),
    "cashToEquity": ("cashOnEquity", True),
    "cashToMarketCap": ("cashOnCapitalize", True),
    # Efficiency
    "assetTurnover": ("revenueOnAsset", False),
    "revenueToWorkingCapital": ("revenueOnWorkCapital", False),
    "daysReceivable": ("daysReceivable", False),
    "daysInventory": ("daysInventory", False),
    "daysPayable": ("daysPayable", False),
    "cashConversionCycle": ("cashCirculation", False),
    "capexToFixedAsset": ("capexOnFixedAsset", True),
}

#: Mapping from (ratio_key -> (tcbs_field_name, multiply_by_100)) for banks.
_BANK_MAP: dict[str, tuple[str, bool]] = {
    # Valuation
    "pe": ("priceToEarning", False),
    "pb": ("priceToBook", False),
    "dividendYield": ("dividend", True),
    "eps": ("earningPerShare", False),
    "bvps": ("bookValuePerShare", False),
    # Profitability
    "roe": ("roe", True),
    "roa": ("roa", True),
    "nim": ("netInterestMargin", True),
    "netProfitToToi": ("postTaxOnToi", True),
    "preProvisionToToi": ("preProvisionOnToi", True),
    "nonInterestToToi": ("nonInterestOnToi", True),
    # Growth
    "loanGrowth": ("loanGrowth", True),
    "epsGrowth": ("epsChange", True),
    "bvpsGrowth": ("bookValuePerShareChange", True),
    # Efficiency
    "cir": ("costToIncome", True),
    # Liquidity / funding
    "ldr": ("loanOnDeposit", True),
    "lar": ("loanOnAsset", True),
    "loanToEarningAsset": ("loanOnEarnAsset", True),
    "depositToEarningAsset": ("depositOnEarnAsset", True),
    "liquidityToLiability": ("liquidityOnLiability", True),
    # Asset quality
    "npl": ("nonPerformingLoans", True),
    "provisionCoverage": ("provisionOnNonPerformingLoans", True),
    "badDebtToAsset": ("badDebtOnAsset", True),
    "writeoffRate": ("writeoffDebt", True),
}


def _finite_float(value: object) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        num = float(value)
    elif isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            num = float(text)
        except ValueError:
            return None
    else:
        return None
    return num if math.isfinite(num) else None


def _opt_int(value: object) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and math.isfinite(value):
        return int(value)
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def _tcbs_period(
    row: Mapping[str, object], *, mode: Literal["annual", "quarter"]
) -> date | None:
    year = _opt_int(row.get("year"))
    if year is None or not 1900 <= year <= 2100:
        return None
    if mode == "annual":
        return date(year, 12, 31)
    q = _opt_int(row.get("quarter"))
    if q not in _QUARTER_END:
        return None
    month, day = _QUARTER_END[q]
    return date(year, month, day)


def parse_tcbs_rows(
    rows: Sequence[Mapping[str, object]],
    *,
    symbol: str,
    sector: str | None,
    mode: Literal["annual", "quarter"],
    data_as_of: date,
    is_bank: bool | None = None,
) -> list[RatioRecord]:
    """Convert raw TCBS MCP rows into trimmed :class:`RatioRecord` objects."""
    code = symbol.strip().upper()
    group = ratio_group_for(sector)
    bank_mode = (group == "banks") if is_bank is None else is_bank
    field_map = _BANK_MAP if bank_mode else _NON_BANK_MAP

    deduped: dict[date, RatioRecord] = {}
    for row in rows:
        if not isinstance(row, Mapping):
            continue
        period = _tcbs_period(row, mode=mode)
        if period is None:
            continue
        mapped: dict[str, float | None] = {}
        for target_key, (src_key, is_pct) in field_map.items():
            val = _finite_float(row.get(src_key))
            if val is not None and is_pct:
                val = val * 100.0
            mapped[target_key] = val
        trimmed = trim_ratios(mapped, sector)
        if all(value is None for value in trimmed.values()):
            continue
        deduped[period] = RatioRecord(
            symbol=code,
            period=period,
            period_type=mode,
            ratio_group=group,
            ratios=trimmed,
            source="tcbs",
            data_as_of=data_as_of,
        )
    return [deduped[p] for p in sorted(deduped, reverse=True)]


def load_tcbs_cache(
    cache_dir: Path,
    *,
    sector_by_ticker: Mapping[str, str],
    data_as_of: date,
) -> list[RatioRecord]:
    """Load and parse all ``{TICKER}.json`` files in ``cache_dir``."""
    records: list[RatioRecord] = []
    for path in sorted(cache_dir.glob("*.json")):
        if path.name.startswith("_"):
            continue
        payload = json.loads(path.read_text(encoding="utf-8"))
        symbol = str(payload.get("symbol") or path.stem).strip().upper()
        sector = sector_by_ticker.get(symbol)
        is_bank = payload.get("is_bank")
        is_bank_flag = bool(is_bank) if isinstance(is_bank, bool) else None
        annual_rows = payload.get("annual") or []
        quarter_rows = payload.get("quarter") or []
        if isinstance(annual_rows, list):
            records.extend(
                parse_tcbs_rows(
                    annual_rows,
                    symbol=symbol,
                    sector=sector,
                    mode="annual",
                    data_as_of=data_as_of,
                    is_bank=is_bank_flag,
                )
            )
        if isinstance(quarter_rows, list):
            records.extend(
                parse_tcbs_rows(
                    quarter_rows,
                    symbol=symbol,
                    sector=sector,
                    mode="quarter",
                    data_as_of=data_as_of,
                    is_bank=is_bank_flag,
                )
            )
    return records


def _has_any_value(ratios: Mapping[str, float | None]) -> bool:
    return any(value is not None for value in ratios.values())


def merge_ratio_records(
    existing: Sequence[RatioRecord],
    tcbs_records: Sequence[RatioRecord],
    *,
    sector_by_ticker: Mapping[str, str],
) -> tuple[list[RatioRecord], list[RatioRecord]]:
    """Merge TCBS records into existing SSI records.

    Returns ``(to_upsert, all_merged_records)``:
    - Existing ``ttm`` rows keep every non-null SSI value and fill any
      ``None``/missing keys from the matching TCBS ``quarter`` row for the same
      ``(symbol, period)``.
    - Overlapping ``annual`` rows keep every non-null SSI value and fill any
      ``None``/missing keys (plus missing years/tickers) from TCBS.
    - ``quarter`` rows prefer TCBS values (replacing all-null SSI Q4 rows and
      backfilling Q1-Q4), falling back to any non-null existing values.
    """
    by_key: dict[tuple[str, date, str], RatioRecord] = {
        (r.symbol.upper(), r.period, r.period_type): r for r in existing
    }
    to_upsert: dict[tuple[str, date, str], RatioRecord] = {}
    tcbs_quarter_by_key: dict[tuple[str, date], RatioRecord] = {
        (r.symbol.upper(), r.period): r
        for r in tcbs_records
        if r.period_type == "quarter"
    }

    for tcbs in tcbs_records:
        key = (tcbs.symbol.upper(), tcbs.period, tcbs.period_type)
        sector = sector_by_ticker.get(tcbs.symbol.upper())
        cur = by_key.get(key)
        if cur is None:
            by_key[key] = tcbs
            to_upsert[key] = tcbs
            continue

        if tcbs.period_type == "annual":
            merged_ratios = dict(cur.ratios)
            changed = False
            for k, v in tcbs.ratios.items():
                if merged_ratios.get(k) is None and v is not None:
                    merged_ratios[k] = v
                    changed = True
            if not _has_any_value(cur.ratios) and _has_any_value(merged_ratios):
                source = tcbs.source
            else:
                source = cur.source
            trimmed = trim_ratios(merged_ratios, sector)
            if changed or cur.ratios != trimmed:
                updated = cur.model_copy(
                    update={
                        "ratios": trimmed,
                        "source": source,
                        "data_as_of": max(cur.data_as_of, tcbs.data_as_of),
                    }
                )
                by_key[key] = updated
                to_upsert[key] = updated
        elif tcbs.period_type == "quarter":
            merged_ratios = dict(tcbs.ratios)
            for k, v in cur.ratios.items():
                if merged_ratios.get(k) is None and v is not None:
                    merged_ratios[k] = v
            trimmed = trim_ratios(merged_ratios, sector)
            if cur.ratios != trimmed or cur.source != tcbs.source:
                updated = tcbs.model_copy(
                    update={
                        "ratios": trimmed,
                        "ratio_group": ratio_group_for(sector),
                    }
                )
                by_key[key] = updated
                to_upsert[key] = updated

    for cur in existing:
        if cur.period_type != "ttm":
            continue
        sym = cur.symbol.upper()
        tcbs_q = tcbs_quarter_by_key.get((sym, cur.period))
        if tcbs_q is None:
            continue
        sector = sector_by_ticker.get(sym)
        merged_ratios = dict(cur.ratios)
        changed = False
        for k, v in tcbs_q.ratios.items():
            if merged_ratios.get(k) is None and v is not None:
                merged_ratios[k] = v
                changed = True
        trimmed = trim_ratios(merged_ratios, sector)
        if changed or cur.ratios != trimmed:
            source = (
                tcbs_q.source
                if not _has_any_value(cur.ratios) and _has_any_value(merged_ratios)
                else cur.source
            )
            key = (sym, cur.period, "ttm")
            updated = cur.model_copy(
                update={
                    "ratios": trimmed,
                    "ratio_group": ratio_group_for(sector),
                    "source": source,
                    "data_as_of": max(cur.data_as_of, tcbs_q.data_as_of),
                }
            )
            by_key[key] = updated
            to_upsert[key] = updated

    return list(to_upsert.values()), list(by_key.values())


def _chunked(
    seq: Sequence[RatioRecord] | Sequence[SectorStatisticRecord], size: int
) -> Iterable[Sequence[RatioRecord] | Sequence[SectorStatisticRecord]]:
    for idx in range(0, len(seq), size):
        yield seq[idx : idx + size]


def import_tcbs_cache(
    session_factory: sessionmaker[Session],
    cache_dir: Path,
    *,
    data_as_of: date | None = None,
    batch_size: int = 250,
) -> dict[str, int]:
    """Import TCBS cache into ``v2_financial_ratios`` and ``v2_sector_statistics``.

    Reads ``v2_sector_map`` and existing ``ttm``/``annual``/``quarter`` ratio
    rows, merges TCBS ratios locally (including enriching ``ttm`` rows from the
    matching TCBS ``quarter`` row), recomputes ``v2_sector_statistics`` for
    all period types locally, and upserts changed rows in batches.
    """
    as_of = data_as_of or date.today()
    with session_scope(session_factory) as session:
        store = V2Store(session)
        sector_by_ticker = {
            row.ticker.strip().upper(): row.icb_level2_name
            for row in store.list_sectors()
            if row.icb_level2_name
        }
        existing_ttm = store.list_ratios(period_type="ttm")
        existing_annual = store.list_ratios(period_type="annual")
        existing_quarter = store.list_ratios(period_type="quarter")

    tcbs_records = load_tcbs_cache(
        cache_dir, sector_by_ticker=sector_by_ticker, data_as_of=as_of
    )
    to_upsert, all_merged = merge_ratio_records(
        [*existing_ttm, *existing_annual, *existing_quarter],
        tcbs_records,
        sector_by_ticker=sector_by_ticker,
    )

    stats = aggregate_sector_statistics(
        all_merged, sector_by_ticker, source="tcbs", data_as_of=as_of
    )

    ratios_written = 0
    for chunk in _chunked(to_upsert, batch_size):
        with session_scope(session_factory) as session:
            ratios_written += V2Store(session).upsert_ratios(chunk)  # type: ignore[arg-type]

    stats_written = 0
    for chunk in _chunked(stats, batch_size):
        with session_scope(session_factory) as session:
            stats_written += V2Store(session).upsert_sector_statistics(chunk)  # type: ignore[arg-type]

    return {
        "tcbs_parsed": len(tcbs_records),
        "ratios_upserted": ratios_written,
        "sector_stats_upserted": stats_written,
    }


__all__ = [
    "import_tcbs_cache",
    "load_tcbs_cache",
    "merge_ratio_records",
    "parse_tcbs_rows",
]
