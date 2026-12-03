"""Import locally cached TCBS financial ratios into V2 Postgres/SQLite.

Usage:
    python scripts/import_tcbs_ratios.py --cache-dir data/cache/tcbs_ratios
    python scripts/import_tcbs_ratios.py --emit-sql-dir data/cache/tcbs_sql
"""

from __future__ import annotations

import argparse
import json
import os
from datetime import date
from pathlib import Path

from data.db.base import create_engine_for, create_session_factory
from data.settings import get_settings
from data.v2.fundamentals import aggregate_sector_statistics
from data.v2.precompute_schemas import RatioRecord, SectorStatisticRecord
from data.v2.tcbs_import import import_tcbs_cache, load_tcbs_cache, merge_ratio_records


def _sql_str(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def _sql_num(val: float | int | None) -> str:
    return "NULL" if val is None else repr(val)


def _write_ratio_sql_batches(
    out_dir: Path, records: list[RatioRecord], *, batch_size: int = 250
) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    files = 0
    for idx in range(0, len(records), batch_size):
        chunk = records[idx : idx + batch_size]
        values = []
        for r in chunk:
            ratios_json = json.dumps(r.ratios, separators=(",", ":"))
            values.append(
                f"({_sql_str(r.symbol.upper())},{_sql_str(r.period.isoformat())},"
                f"{_sql_str(r.period_type)},{_sql_str(r.ratio_group)},"
                f"{_sql_str(ratios_json)}::jsonb,{_sql_str(r.source)},"
                f"{_sql_str(r.data_as_of.isoformat())})"
            )
        sql = (
            "INSERT INTO v2_financial_ratios "
            "(symbol_code, period, period_type, ratio_group, ratios, source, data_as_of) VALUES\n"
            + ",\n".join(values)
            + "\nON CONFLICT (symbol_code, period, period_type) DO UPDATE SET "
            "ratio_group = EXCLUDED.ratio_group, "
            "ratios = EXCLUDED.ratios, "
            "source = EXCLUDED.source, "
            "data_as_of = EXCLUDED.data_as_of;"
        )
        (out_dir / f"ratios_{files:03d}.sql").write_text(sql, encoding="utf-8")
        files += 1
    return files


def _write_stat_sql_batches(
    out_dir: Path, records: list[SectorStatisticRecord], *, batch_size: int = 250
) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    files = 0
    for idx in range(0, len(records), batch_size):
        chunk = records[idx : idx + batch_size]
        values = []
        for r in chunk:
            ranks_json = json.dumps(r.percentile_ranks, separators=(",", ":"))
            values.append(
                f"({_sql_str(r.sector)},{_sql_str(r.ratio)},{_sql_str(r.period.isoformat())},"
                f"{_sql_str(r.period_type)},{r.n},{_sql_num(r.median)},{_sql_num(r.mean)},"
                f"{_sql_num(r.winsorized_mean)},{_sql_num(r.p5)},{_sql_num(r.p95)},"
                f"{_sql_num(r.minimum)},{_sql_num(r.maximum)},{_sql_str(ranks_json)}::jsonb,"
                f"{_sql_str(r.source)},{_sql_str(r.data_as_of.isoformat())})"
            )
        sql = (
            "INSERT INTO v2_sector_statistics "
            "(sector, ratio, period, period_type, n, median, mean, winsorized_mean, "
            "p5, p95, minimum, maximum, percentile_ranks, source, data_as_of) VALUES\n"
            + ",\n".join(values)
            + "\nON CONFLICT (sector, ratio, period, period_type) DO UPDATE SET "
            "n = EXCLUDED.n, median = EXCLUDED.median, mean = EXCLUDED.mean, "
            "winsorized_mean = EXCLUDED.winsorized_mean, p5 = EXCLUDED.p5, p95 = EXCLUDED.p95, "
            "minimum = EXCLUDED.minimum, maximum = EXCLUDED.maximum, "
            "percentile_ranks = EXCLUDED.percentile_ranks, source = EXCLUDED.source, "
            "data_as_of = EXCLUDED.data_as_of;"
        )
        (out_dir / f"stats_{files:03d}.sql").write_text(sql, encoding="utf-8")
        files += 1
    return files


def main() -> int:
    parser = argparse.ArgumentParser(description="Import cached TCBS ratios to V2 store.")
    parser.add_argument("--cache-dir", type=Path, default=Path("data/cache/tcbs_ratios"))
    parser.add_argument("--database-url", type=str, default="")
    parser.add_argument(
        "--emit-sql-dir",
        type=Path,
        default=None,
        help="Optional directory to write Postgres upsert SQL batches instead of DB connect.",
    )
    parser.add_argument(
        "--sectors-json",
        type=Path,
        default=None,
        help="Optional JSON list of {symbol_code, sector} when using --emit-sql-dir offline.",
    )
    parser.add_argument(
        "--existing-annual-json",
        type=Path,
        default=None,
        help="Optional JSON list of existing annual rows when using --emit-sql-dir offline.",
    )
    parser.add_argument("--batch-size", type=int, default=1500)
    args = parser.parse_args()

    as_of = date.today()
    if args.emit_sql_dir is not None:
        if args.sectors_json is None:
            raise SystemExit("--sectors-json is required with --emit-sql-dir")
        sector_rows = json.loads(args.sectors_json.read_text(encoding="utf-8"))
        sector_by_ticker = {
            str(r["symbol_code"]).upper(): str(r["sector"])
            for r in sector_rows
            if r.get("sector")
        }
        existing_annual: list[RatioRecord] = []
        if args.existing_annual_json is not None and args.existing_annual_json.exists():
            raw_existing = json.loads(args.existing_annual_json.read_text(encoding="utf-8"))
            for r in raw_existing:
                existing_annual.append(
                    RatioRecord(
                        symbol=str(r["symbol_code"]).upper(),
                        period=date.fromisoformat(r["period"]),
                        period_type="annual",
                        ratio_group=r["ratio_group"],
                        ratios=r["ratios"],
                        source=r["source"],
                        data_as_of=date.fromisoformat(r["data_as_of"]),
                    )
                )
        tcbs_records = load_tcbs_cache(
            args.cache_dir, sector_by_ticker=sector_by_ticker, data_as_of=as_of
        )
        to_upsert, all_merged = merge_ratio_records(
            existing_annual, tcbs_records, sector_by_ticker=sector_by_ticker
        )
        stats = aggregate_sector_statistics(
            all_merged, sector_by_ticker, source="tcbs", data_as_of=as_of
        )
        r_files = _write_ratio_sql_batches(args.emit_sql_dir, to_upsert, batch_size=args.batch_size)
        s_files = _write_stat_sql_batches(args.emit_sql_dir, stats, batch_size=args.batch_size)
        print(
            f"tcbs_parsed={len(tcbs_records)} to_upsert={len(to_upsert)} ({r_files} files) "
            f"stats={len(stats)} ({s_files} files)"
        )
        return 0

    db_url = args.database_url or os.environ.get("DATABASE_URL") or get_settings().database_url
    engine = create_engine_for(db_url)
    factory = create_session_factory(engine)
    try:
        summary = import_tcbs_cache(factory, args.cache_dir, data_as_of=as_of)
        print(summary)
        return 0
    finally:
        engine.dispose()


if __name__ == "__main__":
    raise SystemExit(main())
