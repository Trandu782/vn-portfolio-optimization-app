"""Normalize, import, and plan refreshes for TCBS financial statements (V2).

Reads per-ticker JSON dumps fetched via the ``tcbs`` MCP server:
``tcinvest-getIncomeStatementForBank`` / ``NonBank``,
``tcinvest-getBalanceSheetForBank`` / ``NonBank``, and
``tcinvest-getCashFlowForBank`` / ``NonBank``.

Normalizes period dates (including ``quarter == 5`` for annual filings),
scales ``*Growth`` decimal ratios to 0-100 percentages matching
:mod:`data.v2.tcbs_import`, and preserves all finite numeric fields in the DB
JSON column so newly exposed TCBS fields are retained automatically.
"""

from __future__ import annotations

import json
import math
from collections.abc import Callable, Iterable, Mapping, Sequence
from datetime import date
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from data.db.base import session_scope
from data.db.models import V2FinancialRatio
from data.v2.precompute_schemas import StatementRecord
from data.v2.statements import (
    StatementPeriodType,
    StatementTemplateGroup,
    StatementType,
    template_group_for,
)
from data.v2.store import V2Store

_QUARTER_END: dict[int, tuple[int, int]] = {
    1: (3, 31),
    2: (6, 30),
    3: (9, 30),
    4: (12, 31),
}

_METADATA_KEYS: frozenset[str] = frozenset({"ticker", "quarter", "year", "is_bank"})

STATEMENT_TYPES: tuple[StatementType, ...] = (
    "income_statement",
    "balance_sheet",
    "cash_flow",
)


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


def _tcbs_statement_period(
    row: Mapping[str, object], *, mode: StatementPeriodType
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


def _normalize_statement_items(row: Mapping[str, object]) -> dict[str, float | None]:
    """Extract all numeric TCBS statement fields, scaling ``*Growth`` to 0-100%."""
    items: dict[str, float | None] = {}
    for raw_key, raw_val in row.items():
        if not isinstance(raw_key, str) or raw_key in _METADATA_KEYS:
            continue
        num = _finite_float(raw_val)
        if num is not None and raw_key.endswith("Growth"):
            num = num * 100.0
        items[raw_key] = num
    return items


def parse_tcbs_statement_rows(
    rows: Sequence[Mapping[str, object]],
    *,
    symbol: str,
    statement_type: StatementType,
    mode: StatementPeriodType,
    sector: str | None = None,
    data_as_of: date,
    is_bank: bool | None = None,
    source: str = "tcbs",
) -> list[StatementRecord]:
    """Convert raw TCBS statement rows into normalized :class:`StatementRecord` objects."""
    code = symbol.strip().upper()
    if is_bank is None:
        template_group: StatementTemplateGroup = template_group_for(sector)
    else:
        template_group = "bank" if is_bank else "non_bank"

    deduped: dict[date, StatementRecord] = {}
    for row in rows:
        if not isinstance(row, Mapping):
            continue
        period = _tcbs_statement_period(row, mode=mode)
        if period is None:
            continue
        items = _normalize_statement_items(row)
        if not any(val is not None for val in items.values()):
            continue
        deduped[period] = StatementRecord(
            symbol=code,
            statement_type=statement_type,
            period=period,
            period_type=mode,
            template_group=template_group,
            items=items,
            source=source,
            data_as_of=data_as_of,
        )
    return [deduped[p] for p in sorted(deduped, reverse=True)]


def _parse_fetched_date(raw: object, fallback: date) -> date:
    if isinstance(raw, str) and len(raw.strip()) >= 10:
        try:
            return date.fromisoformat(raw.strip()[:10])
        except ValueError:
            return fallback
    return fallback


def parse_tcbs_statement_payload(
    payload: Mapping[str, object],
    *,
    symbol: str | None = None,
    sector: str | None = None,
    data_as_of: date | None = None,
    source: str = "tcbs",
) -> list[StatementRecord]:
    """Parse one ``{TICKER}.json`` statement cache payload into records."""
    resolved_symbol = str(symbol or payload.get("symbol") or "").strip().upper()
    if not resolved_symbol:
        raise ValueError("TCBS statement payload missing symbol")

    raw_is_bank = payload.get("is_bank")
    is_bank_flag = bool(raw_is_bank) if isinstance(raw_is_bank, bool) else None
    as_of = data_as_of or _parse_fetched_date(payload.get("fetched_at"), date.today())

    records: list[StatementRecord] = []
    for stmt_type in STATEMENT_TYPES:
        block = payload.get(stmt_type)
        if not isinstance(block, Mapping):
            continue
        for mode in ("annual", "quarter"):
            raw_rows = block.get(mode)
            if not isinstance(raw_rows, list):
                continue
            records.extend(
                parse_tcbs_statement_rows(
                    raw_rows,
                    symbol=resolved_symbol,
                    statement_type=stmt_type,
                    mode=mode,
                    sector=sector,
                    data_as_of=as_of,
                    is_bank=is_bank_flag,
                    source=source,
                )
            )
    return records


def load_tcbs_statements_cache(
    cache_dir: Path,
    *,
    sector_by_ticker: Mapping[str, str],
    data_as_of: date | None = None,
    tickers: Sequence[str] | None = None,
) -> list[StatementRecord]:
    """Load and parse all ``{TICKER}.json`` files in ``cache_dir``."""
    if not cache_dir.exists():
        return []
    wanted = {t.strip().upper() for t in tickers if t.strip()} if tickers else None
    records: list[StatementRecord] = []
    for path in sorted(cache_dir.glob("*.json")):
        if path.name.startswith("_"):
            continue
        payload = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(payload, Mapping):
            continue
        symbol = str(payload.get("symbol") or path.stem).strip().upper()
        if wanted is not None and symbol not in wanted:
            continue
        records.extend(
            parse_tcbs_statement_payload(
                payload,
                symbol=symbol,
                sector=sector_by_ticker.get(symbol),
                data_as_of=data_as_of,
            )
        )
    return records


def _chunked(
    seq: Sequence[StatementRecord], size: int
) -> Iterable[Sequence[StatementRecord]]:
    for idx in range(0, len(seq), size):
        yield seq[idx : idx + size]


def import_tcbs_statements_cache(
    session_factory: sessionmaker[Session],
    cache_dir: Path,
    *,
    data_as_of: date | None = None,
    batch_size: int = 250,
    tickers: Sequence[str] | None = None,
) -> dict[str, int]:
    """Import locally cached TCBS statement files into ``v2_financial_statements``."""
    with session_scope(session_factory) as session:
        sector_by_ticker = {
            row.ticker.strip().upper(): row.icb_level2_name
            for row in V2Store(session).list_sectors()
            if row.icb_level2_name
        }

    records = load_tcbs_statements_cache(
        cache_dir,
        sector_by_ticker=sector_by_ticker,
        data_as_of=data_as_of,
        tickers=tickers,
    )
    written = 0
    for chunk in _chunked(records, batch_size):
        with session_scope(session_factory) as session:
            written += V2Store(session).upsert_statements(chunk)

    return {
        "statements_parsed": len(records),
        "statements_upserted": written,
    }


def expected_latest_annual_period(as_of: date) -> date:
    """Return the latest annual period whose ~90-day audit deadline (Mar 31) has passed."""
    if as_of >= date(as_of.year, 3, 31):
        return date(as_of.year - 1, 12, 31)
    return date(as_of.year - 2, 12, 31)


def expected_latest_quarter_period(as_of: date) -> date:
    """Return the latest quarterly period whose ~45-day filing deadline has passed.

    VN deadlines: Q4 due Feb 15, Q1 due May 15, Q2 due Aug 15, Q3 due Nov 15.
    """
    y = as_of.year
    if as_of >= date(y, 11, 15):
        return date(y, 9, 30)
    if as_of >= date(y, 8, 15):
        return date(y, 6, 30)
    if as_of >= date(y, 5, 15):
        return date(y, 3, 31)
    if as_of >= date(y, 2, 15):
        return date(y - 1, 12, 31)
    return date(y - 1, 9, 30)


class StaleTickerPlan(BaseModel):
    """Refresh recommendation for one ticker based on VN filing deadlines."""

    model_config = ConfigDict(frozen=True)

    symbol: str
    sector: str | None = None
    is_bank: bool
    mode: Literal["backfill", "incremental", "current"]
    reasons: list[str]
    annual_from_year: int
    quarter_from_year: int
    latest_annual: date | None = None
    latest_quarter: date | None = None
    expected_annual: date
    expected_quarter: date


def find_stale_tickers(
    session_factory: sessionmaker[Session],
    *,
    as_of: date | None = None,
    tickers: Sequence[str] | None = None,
    only_stale: bool = True,
    limit: int | None = None,
    backfill_annual_from_year: int = 2015,
    backfill_quarter_from_year: int = 2018,
) -> list[StaleTickerPlan]:
    """Identify tickers whose stored financial statements are missing or stale.

    Default universe matches existing fundamentals coverage: all tickers in
    ``v2_sector_map`` that have at least one row in ``v2_financial_ratios``.
    """
    ref_date = as_of or date.today()
    exp_annual = expected_latest_annual_period(ref_date)
    exp_quarter = expected_latest_quarter_period(ref_date)
    incremental_from_year = ref_date.year - 1

    with session_scope(session_factory) as session:
        store = V2Store(session)
        sector_by_ticker = {
            row.ticker.strip().upper(): row.icb_level2_name
            for row in store.list_sectors()
            if row.icb_level2_name
        }
        ratio_tickers = {
            str(sym).strip().upper()
            for sym in session.scalars(select(V2FinancialRatio.symbol_code).distinct())
        }
        freshness = store.statement_freshness_summary()

    if tickers:
        universe = list(
            dict.fromkeys(t.strip().upper() for t in tickers if t.strip())
        )
    else:
        universe = sorted(set(sector_by_ticker) & ratio_tickers)

    plans: list[StaleTickerPlan] = []
    for sym in universe:
        sector = sector_by_ticker.get(sym)
        is_bank = template_group_for(sector) == "bank"
        sym_fresh = freshness.get(sym, {})
        latest_annual = sym_fresh.get("annual")
        latest_quarter = sym_fresh.get("quarter")

        reasons: list[str] = []
        if latest_annual is None:
            reasons.append("missing_annual")
        elif latest_annual < exp_annual:
            reasons.append(f"stale_annual({latest_annual}<{exp_annual})")

        if latest_quarter is None:
            reasons.append("missing_quarter")
        elif latest_quarter < exp_quarter:
            reasons.append(f"stale_quarter({latest_quarter}<{exp_quarter})")

        if latest_annual is None or latest_quarter is None:
            mode: Literal["backfill", "incremental", "current"] = "backfill"
            ann_from = backfill_annual_from_year
            qtr_from = backfill_quarter_from_year
        elif reasons:
            mode = "incremental"
            ann_from = incremental_from_year
            qtr_from = incremental_from_year
        else:
            mode = "current"
            ann_from = incremental_from_year
            qtr_from = incremental_from_year

        if only_stale and mode == "current":
            continue

        plans.append(
            StaleTickerPlan(
                symbol=sym,
                sector=sector,
                is_bank=is_bank,
                mode=mode,
                reasons=reasons,
                annual_from_year=ann_from,
                quarter_from_year=qtr_from,
                latest_annual=latest_annual,
                latest_quarter=latest_quarter,
                expected_annual=exp_annual,
                expected_quarter=exp_quarter,
            )
        )
        if limit is not None and limit > 0 and len(plans) >= limit:
            break

    return plans


class R2ManifestConflictError(RuntimeError):
    """Raised when R2 manifest.json changed between snapshot pull and promote."""


def run_with_r2_optimistic_lock[T](
    *,
    read_manifest: Callable[[], tuple[str, str]],
    work: Callable[[], T],
    promote: Callable[[], None],
    retry_on_conflict: bool = False,
) -> T:
    """Execute ``work()`` against R2 with optimistic concurrency on ``manifest.json``.

    Records ``(version, sha256)`` before ``work()`` pulls/mutates a snapshot,
    re-reads ``manifest.json`` right before calling ``promote()``, and aborts
    with :class:`R2ManifestConflictError` if a concurrent run promoted a newer
    snapshot in the meantime (retrying at most once when ``retry_on_conflict``
    is ``True``).
    """
    attempts = 2 if retry_on_conflict else 1
    for attempt in range(1, attempts + 1):
        before_version, before_sha = read_manifest()
        result = work()
        after_version, after_sha = read_manifest()
        if after_version == before_version and after_sha == before_sha:
            promote()
            return result
        if attempt < attempts:
            continue
        raise R2ManifestConflictError(
            "R2 manifest.json changed while merging TCBS fundamentals "
            f"(pulled {before_version} [{before_sha[:12]}], "
            f"now {after_version} [{after_sha[:12]}]); aborting promote to avoid "
            "overwriting concurrent precompute."
        )
    raise AssertionError("unreachable")


__all__ = [
    "STATEMENT_TYPES",
    "R2ManifestConflictError",
    "StaleTickerPlan",
    "expected_latest_annual_period",
    "expected_latest_quarter_period",
    "find_stale_tickers",
    "import_tcbs_statements_cache",
    "load_tcbs_statements_cache",
    "parse_tcbs_statement_payload",
    "parse_tcbs_statement_rows",
    "run_with_r2_optimistic_lock",
]
