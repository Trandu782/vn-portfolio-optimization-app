"""Unified CLI for planning, importing, and promoting TCBS fundamentals (statements + ratios).

Usage:
    # Plan stale tickers from R2 or local DB
    python scripts/import_tcbs_fundamentals.py --plan-stale --target r2
    python scripts/import_tcbs_fundamentals.py --plan-stale --target sqlite --tickers FPT VCB

    # Import cached statements and/or ratios into R2 (optimistic lock on manifest.json)
    python scripts/import_tcbs_fundamentals.py --import-all --target r2
    python scripts/import_tcbs_fundamentals.py --import-statements --target sqlite

    # Emit Postgres ON CONFLICT SQL batch files offline
    python scripts/import_tcbs_fundamentals.py --import-all --target sql \
      --emit-sql-dir data/cache/tcbs_sql --sectors-json sectors.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
for _pkg in (ROOT / "packages" / "core", ROOT / "packages" / "data", ROOT / "scripts"):
    if str(_pkg) not in sys.path:
        sys.path.insert(0, str(_pkg))

import r2_snapshot  # noqa: E402
from data.db.base import create_engine_for, create_session_factory  # noqa: E402
from data.db.r2_client import R2NotFoundError  # noqa: E402
from data.db.r2_snapshot import SnapshotManifest  # noqa: E402
from data.settings import get_settings  # noqa: E402
from data.v2.fundamentals import aggregate_sector_statistics  # noqa: E402
from data.v2.precompute_schemas import RatioRecord, StatementRecord  # noqa: E402
from data.v2.tcbs_import import (  # noqa: E402
    import_tcbs_cache,
    load_tcbs_cache,
    merge_ratio_records,
)
from data.v2.tcbs_statements_import import (  # noqa: E402
    R2ManifestConflictError,
    find_stale_tickers,
    import_tcbs_statements_cache,
    load_tcbs_statements_cache,
    run_with_r2_optimistic_lock,
)
from import_tcbs_ratios import (  # noqa: E402
    _sql_str,
    _write_ratio_sql_batches,
    _write_stat_sql_batches,
)


def _write_statement_sql_batches(
    out_dir: Path, records: list[StatementRecord], *, batch_size: int = 250
) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    files = 0
    for idx in range(0, len(records), batch_size):
        chunk = records[idx : idx + batch_size]
        values = []
        for r in chunk:
            items_json = json.dumps(r.items, separators=(",", ":"))
            values.append(
                f"({_sql_str(r.symbol.upper())},{_sql_str(r.statement_type)},"
                f"{_sql_str(r.period.isoformat())},{_sql_str(r.period_type)},"
                f"{_sql_str(r.template_group)},{_sql_str(items_json)}::jsonb,"
                f"{_sql_str(r.source)},{_sql_str(r.data_as_of.isoformat())})"
            )
        sql = (
            "INSERT INTO v2_financial_statements "
            "(symbol_code, statement_type, period, period_type, template_group, "
            "items, source, data_as_of) VALUES\n"
            + ",\n".join(values)
            + "\nON CONFLICT (symbol_code, statement_type, period, period_type) DO UPDATE SET "
            "template_group = EXCLUDED.template_group, "
            "items = EXCLUDED.items, "
            "source = EXCLUDED.source, "
            "data_as_of = EXCLUDED.data_as_of;"
        )
        (out_dir / f"statements_{files:03d}.sql").write_text(sql, encoding="utf-8")
        files += 1
    return files


def _read_r2_manifest_version() -> tuple[str, str]:
    settings = get_settings()
    with r2_snapshot._r2_client_from_settings() as client:
        try:
            raw, _ = client.get_json(settings.r2_manifest_key)
        except R2NotFoundError:
            return ("", "")
        if not raw:
            return ("", "")
        manifest = SnapshotManifest.from_dict(raw)
        return (manifest.version, manifest.sha256)


def _run_db_operations(
    db_url: str,
    args: argparse.Namespace,
    *,
    as_of: date,
) -> dict[str, object]:
    engine = create_engine_for(db_url)
    factory = create_session_factory(engine)
    try:
        summary: dict[str, object] = {}
        if args.import_statements or args.import_all:
            summary["statements"] = import_tcbs_statements_cache(
                factory,
                args.statements_dir,
                data_as_of=as_of,
                batch_size=args.batch_size,
                tickers=args.tickers,
            )
        if args.import_ratios or args.import_all:
            summary["ratios"] = import_tcbs_cache(
                factory,
                args.ratios_dir,
                data_as_of=as_of,
                batch_size=args.batch_size,
            )
        if args.plan_stale:
            plans = find_stale_tickers(
                factory,
                as_of=as_of,
                tickers=args.tickers,
                only_stale=args.only_stale,
                limit=args.limit,
            )
            summary["plan"] = [plan.model_dump(mode="json") for plan in plans]
        return summary
    finally:
        engine.dispose()


def _run_sql_target(args: argparse.Namespace, *, as_of: date) -> int:
    if args.emit_sql_dir is None:
        raise SystemExit("--emit-sql-dir is required for --target sql")
    if args.sectors_json is None:
        raise SystemExit("--sectors-json is required for --target sql")

    sector_rows = json.loads(args.sectors_json.read_text(encoding="utf-8"))
    sector_by_ticker = {
        str(r["symbol_code"]).upper(): str(r["sector"])
        for r in sector_rows
        if r.get("sector")
    }
    output: dict[str, object] = {}
    if args.import_statements or args.import_all:
        stmt_records = load_tcbs_statements_cache(
            args.statements_dir,
            sector_by_ticker=sector_by_ticker,
            data_as_of=as_of,
            tickers=args.tickers,
        )
        stmt_files = _write_statement_sql_batches(
            args.emit_sql_dir, stmt_records, batch_size=args.batch_size
        )
        output["statements"] = {
            "parsed": len(stmt_records),
            "sql_files": stmt_files,
        }
    if args.import_ratios or args.import_all:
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
            args.ratios_dir, sector_by_ticker=sector_by_ticker, data_as_of=as_of
        )
        to_upsert, all_merged = merge_ratio_records(
            existing_annual, tcbs_records, sector_by_ticker=sector_by_ticker
        )
        stats = aggregate_sector_statistics(
            all_merged, sector_by_ticker, source="tcbs", data_as_of=as_of
        )
        r_files = _write_ratio_sql_batches(
            args.emit_sql_dir, to_upsert, batch_size=args.batch_size
        )
        s_files = _write_stat_sql_batches(
            args.emit_sql_dir, stats, batch_size=args.batch_size
        )
        output["ratios"] = {
            "tcbs_parsed": len(tcbs_records),
            "to_upsert": len(to_upsert),
            "ratio_sql_files": r_files,
            "stats_sql_files": s_files,
        }
    print(json.dumps(output, indent=2))
    return 0


def _run_r2_target(args: argparse.Namespace, *, as_of: date) -> int:
    if args.plan_stale and not (args.import_statements or args.import_ratios or args.import_all):
        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp_db = Path(tmp_dir) / "vnopt-plan.db"
            r2_snapshot.main(["pull", "--out", str(tmp_db), "--allow-missing"])
            r2_snapshot._run_alembic_upgrade(tmp_db)
            summary = _run_db_operations(
                f"sqlite:///{tmp_db.as_posix()}", args, as_of=as_of
            )
            print(json.dumps(summary["plan"], indent=2))
        return 0

    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_db = Path(tmp_dir) / "vnopt-r2.db"

        def _work() -> dict[str, object]:
            tmp_db.unlink(missing_ok=True)
            r2_snapshot.main(["pull", "--out", str(tmp_db), "--allow-missing"])
            r2_snapshot._run_alembic_upgrade(tmp_db)
            summary = _run_db_operations(
                f"sqlite:///{tmp_db.as_posix()}", args, as_of=as_of
            )
            r2_snapshot._check_sqlite_integrity(tmp_db)
            return summary

        def _promote() -> None:
            exit_code = r2_snapshot.main(["push", str(tmp_db), "--promote"])
            if exit_code != 0:
                raise RuntimeError(f"r2_snapshot push failed with exit code {exit_code}")

        try:
            summary = run_with_r2_optimistic_lock(
                read_manifest=_read_r2_manifest_version,
                work=_work,
                promote=_promote,
                retry_on_conflict=args.retry_on_conflict,
            )
        except R2ManifestConflictError as exc:
            print(f"ERROR: {exc}", file=sys.stderr)
            return 3

    print(json.dumps(summary, indent=2))
    return 0


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Plan, import, and promote TCBS fundamentals (statements & ratios)."
    )
    parser.add_argument(
        "--plan-stale",
        action="store_true",
        help="Output JSON plan of tickers needing backfill or incremental refresh.",
    )
    parser.add_argument(
        "--import-statements",
        action="store_true",
        help="Import cached statement JSONs into v2_financial_statements.",
    )
    parser.add_argument(
        "--import-ratios",
        action="store_true",
        help="Import cached ratio JSONs into v2_financial_ratios and recompute sector stats.",
    )
    parser.add_argument(
        "--import-all",
        action="store_true",
        help="Import both statements and ratios caches.",
    )
    parser.add_argument(
        "--statements-dir",
        type=Path,
        default=Path("data/cache/tcbs_statements"),
        help="Directory holding {TICKER}.json statement dumps.",
    )
    parser.add_argument(
        "--ratios-dir",
        type=Path,
        default=Path("data/cache/tcbs_ratios"),
        help="Directory holding {TICKER}.json ratio dumps.",
    )
    parser.add_argument(
        "--target",
        choices=("sqlite", "r2", "supabase", "sql"),
        default="sqlite",
        help="Target storage backend.",
    )
    parser.add_argument("--database-url", type=str, default="")
    parser.add_argument("--tickers", nargs="*", default=None, help="Optional ticker filter.")
    parser.add_argument("--limit", type=int, default=None, help="Optional plan limit.")
    parser.add_argument(
        "--only-stale",
        action=argparse.BooleanOptionalAction,
        default=True,
        help="With --plan-stale, exclude up-to-date tickers (default: true).",
    )
    parser.add_argument(
        "--retry-on-conflict",
        action="store_true",
        help="With --target r2, retry once if manifest.json changed before promote.",
    )
    parser.add_argument("--batch-size", type=int, default=250)
    parser.add_argument("--as-of", type=str, default="", help="Override reference YYYY-MM-DD.")
    parser.add_argument("--emit-sql-dir", type=Path, default=None)
    parser.add_argument("--sectors-json", type=Path, default=None)
    parser.add_argument("--existing-annual-json", type=Path, default=None)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    if not (
        args.plan_stale
        or args.import_statements
        or args.import_ratios
        or args.import_all
    ):
        print(
            "Specify at least one action: --plan-stale, --import-statements, "
            "--import-ratios, or --import-all",
            file=sys.stderr,
        )
        return 2

    as_of = date.fromisoformat(args.as_of) if args.as_of else date.today()

    if args.target == "sql":
        return _run_sql_target(args, as_of=as_of)
    if args.target == "r2":
        return _run_r2_target(args, as_of=as_of)

    db_url = args.database_url or os.environ.get("DATABASE_URL") or get_settings().database_url
    summary = _run_db_operations(db_url, args, as_of=as_of)
    if args.plan_stale and not (
        args.import_statements or args.import_ratios or args.import_all
    ):
        print(json.dumps(summary["plan"], indent=2))
    else:
        print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
