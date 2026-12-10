"""Unit tests for TCBS financial statement import, staleness planning, and R2 locking."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import pytest

from data.db.base import create_all, create_engine_for, create_session_factory, session_scope
from data.v2.precompute_schemas import RatioRecord, StatementRecord
from data.v2.schemas import SectorMap
from data.v2.store import V2Store
from data.v2.tcbs_statements_import import (
    R2ManifestConflictError,
    expected_latest_annual_period,
    expected_latest_quarter_period,
    find_stale_tickers,
    import_tcbs_statements_cache,
    parse_tcbs_statement_rows,
    run_with_r2_optimistic_lock,
)

AS_OF = date(2026, 12, 10)


def test_parse_tcbs_statement_rows_quarter5_growth_and_unknown_fields() -> None:
    nonbank = parse_tcbs_statement_rows(
        [
            {
                "ticker": "FPT",
                "quarter": 5,
                "year": 2025,
                "revenue": 70_100.5,
                "grossProfit": 26_500.0,
                "yearRevenueGrowth": 0.116,
                "quarterRevenueGrowth": -0.036,
                "futureNewTcbsField": 123.45,
            }
        ],
        symbol="FPT",
        statement_type="income_statement",
        mode="annual",
        sector="Technology",
        data_as_of=AS_OF,
    )
    assert len(nonbank) == 1
    rec = nonbank[0]
    assert rec.period == date(2025, 12, 31)
    assert rec.period_type == "annual"
    assert rec.template_group == "non_bank"
    assert rec.items["revenue"] == pytest.approx(70_100.5)
    assert rec.items["yearRevenueGrowth"] == pytest.approx(11.6)
    assert rec.items["quarterRevenueGrowth"] == pytest.approx(-3.6)
    assert rec.items["futureNewTcbsField"] == pytest.approx(123.45)

    bank = parse_tcbs_statement_rows(
        [
            {
                "ticker": "VCB",
                "quarter": 3,
                "year": 2026,
                "netInterestIncome": 14_200.0,
                "totalOperationIncome": 18_500.0,
                "yearNetInterestIncomeGrowth": 0.084,
            }
        ],
        symbol="VCB",
        statement_type="income_statement",
        mode="quarter",
        sector="Banks",
        data_as_of=AS_OF,
    )
    assert len(bank) == 1
    assert bank[0].period == date(2026, 9, 30)
    assert bank[0].template_group == "bank"
    assert bank[0].items["yearNetInterestIncomeGrowth"] == pytest.approx(8.4)


def test_import_tcbs_statements_cache_and_staleness_planner(tmp_path: Path) -> None:
    engine = create_engine_for(f"sqlite:///{(tmp_path / 'import.db').as_posix()}")
    create_all(engine)
    factory = create_session_factory(engine)
    try:
        with session_scope(factory) as session:
            store = V2Store(session)
            store.upsert_sectors(
                [
                    SectorMap(
                        ticker="FPT",
                        exchange="HOSE",
                        icb_level2_name="Technology",
                        source="test",
                        as_of=AS_OF,
                    ),
                    SectorMap(
                        ticker="VCB",
                        exchange="HOSE",
                        icb_level2_name="Banks",
                        source="test",
                        as_of=AS_OF,
                    ),
                ]
            )
            store.upsert_ratios(
                [
                    RatioRecord(
                        symbol="FPT",
                        period=date(2025, 12, 31),
                        period_type="annual",
                        ratio_group="general",
                        ratios={"roe": 28.0},
                        source="tcbs",
                        data_as_of=AS_OF,
                    ),
                    RatioRecord(
                        symbol="VCB",
                        period=date(2025, 12, 31),
                        period_type="annual",
                        ratio_group="banks",
                        ratios={"roe": 18.0},
                        source="tcbs",
                        data_as_of=AS_OF,
                    ),
                ]
            )

        cache_dir = tmp_path / "tcbs_statements"
        cache_dir.mkdir(parents=True)
        (cache_dir / "FPT.json").write_text(
            json.dumps(
                {
                    "symbol": "FPT",
                    "is_bank": False,
                    "fetched_at": "2026-12-10",
                    "income_statement": {
                        "annual": [{"quarter": 5, "year": 2025, "revenue": 70_100}],
                        "quarter": [{"quarter": 3, "year": 2026, "revenue": 18_200}],
                    },
                    "balance_sheet": {
                        "annual": [{"quarter": 5, "year": 2025, "totalAsset": 80_000}],
                        "quarter": [{"quarter": 3, "year": 2026, "totalAsset": 85_000}],
                    },
                    "cash_flow": {
                        "annual": [{"quarter": 5, "year": 2025, "fromSale": 12_000}],
                        "quarter": [{"quarter": 3, "year": 2026, "fromSale": 3_400}],
                    },
                }
            ),
            encoding="utf-8",
        )
        # VCB only has 2024 annual & Q2/2026 -> stale for 2025 annual & Q3/2026
        with session_scope(factory) as session:
            V2Store(session).upsert_statements(
                [
                    StatementRecord(
                        symbol="VCB",
                        statement_type="income_statement",
                        period=date(2024, 12, 31),
                        period_type="annual",
                        template_group="bank",
                        items={"netInterestIncome": 50_000.0},
                        source="tcbs",
                        data_as_of=AS_OF,
                    ),
                    StatementRecord(
                        symbol="VCB",
                        statement_type="income_statement",
                        period=date(2026, 6, 30),
                        period_type="quarter",
                        template_group="bank",
                        items={"netInterestIncome": 13_000.0},
                        source="tcbs",
                        data_as_of=AS_OF,
                    ),
                ]
            )

        summary = import_tcbs_statements_cache(factory, cache_dir, data_as_of=AS_OF)
        assert summary["statements_parsed"] == 6
        assert summary["statements_upserted"] == 6

        stale_plans = find_stale_tickers(factory, as_of=AS_OF)
        # FPT is up-to-date (2025 annual & Q3/2026); only VCB is stale
        assert [p.symbol for p in stale_plans] == ["VCB"]
        assert stale_plans[0].mode == "incremental"
        assert stale_plans[0].is_bank is True
        assert stale_plans[0].annual_from_year == 2025
    finally:
        engine.dispose()


def test_expected_reporting_deadlines() -> None:
    assert expected_latest_annual_period(date(2026, 3, 30)) == date(2024, 12, 31)
    assert expected_latest_annual_period(date(2026, 3, 31)) == date(2025, 12, 31)
    assert expected_latest_quarter_period(date(2026, 2, 14)) == date(2025, 9, 30)
    assert expected_latest_quarter_period(date(2026, 2, 15)) == date(2025, 12, 31)
    assert expected_latest_quarter_period(date(2026, 5, 15)) == date(2026, 3, 31)
    assert expected_latest_quarter_period(date(2026, 8, 15)) == date(2026, 6, 30)
    assert expected_latest_quarter_period(date(2026, 11, 15)) == date(2026, 9, 30)


def test_r2_optimistic_lock_aborts_on_concurrent_manifest_change() -> None:
    reads = iter([("v1", "sha-1"), ("v2", "sha-2")])
    promoted: list[bool] = []

    with pytest.raises(R2ManifestConflictError, match="aborting promote"):
        run_with_r2_optimistic_lock(
            read_manifest=lambda: next(reads),
            work=lambda: "done",
            promote=lambda: promoted.append(True),
            retry_on_conflict=False,
        )
    assert promoted == []


def test_r2_optimistic_lock_retries_once_when_enabled() -> None:
    reads = iter(
        [
            ("v1", "sha-1"),
            ("v2", "sha-2"),
            ("v2", "sha-2"),
            ("v2", "sha-2"),
        ]
    )
    promoted: list[bool] = []
    work_calls = 0

    def _work() -> str:
        nonlocal work_calls
        work_calls += 1
        return f"attempt-{work_calls}"

    result = run_with_r2_optimistic_lock(
        read_manifest=lambda: next(reads),
        work=_work,
        promote=lambda: promoted.append(True),
        retry_on_conflict=True,
    )
    assert result == "attempt-2"
    assert work_calls == 2
    assert promoted == [True]
