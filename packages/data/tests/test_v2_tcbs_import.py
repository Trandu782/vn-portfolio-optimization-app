"""Unit tests for TCBS ratio normalization, SSI merge, and cache import."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import pytest

from data.db.base import create_all, create_engine_for, create_session_factory, session_scope
from data.v2.precompute_schemas import RatioRecord
from data.v2.schemas import SectorMap
from data.v2.store import V2Store
from data.v2.tcbs_import import (
    import_tcbs_cache,
    merge_ratio_records,
    parse_tcbs_rows,
)

AS_OF = date(2026, 12, 3)


def test_parse_tcbs_rows_normalizes_nonbank_and_bank() -> None:
    nonbank = parse_tcbs_rows(
        [
            {
                "ticker": "FPT",
                "quarter": 5,
                "year": 2025,
                "roe": 0.283,
                "roa": 0.117,
                "grossProfitMargin": 0.369,
                "postTaxMargin": 0.134,
                "debtOnEquity": 0.5,
                "debtOnAsset": 0.2,
                "currentPayment": 1.4,
                "quickPayment": 1.3,
                "priceToEarning": 16.9,
                "priceToBook": 4.3,
                "dividend": 0.024,
            }
        ],
        symbol="FPT",
        sector="Technology",
        mode="annual",
        data_as_of=AS_OF,
    )
    assert len(nonbank) == 1
    assert nonbank[0].period == date(2025, 12, 31)
    assert nonbank[0].period_type == "annual"
    assert nonbank[0].ratios["roe"] == pytest.approx(28.3)
    assert nonbank[0].ratios["netProfitMargin"] == pytest.approx(13.4)
    assert nonbank[0].ratios["dividendYield"] == pytest.approx(2.4)
    assert nonbank[0].ratios["roic"] is None

    bank = parse_tcbs_rows(
        [
            {
                "ticker": "VCB",
                "quarter": 4,
                "year": 2025,
                "roe": 0.167,
                "roa": 0.016,
                "nonPerformingLoans": 0.006,
                "netInterestMargin": 0.026,
                "costToIncome": 0.348,
                "loanOnDeposit": 1.001,
                "provisionOnNonPerformingLoans": 2.572,
                "earningPerShare": 4214,
                "bookValuePerShare": 26878,
                "priceToEarning": 13.5,
                "priceToBook": 2.1,
            }
        ],
        symbol="VCB",
        sector="Banks",
        mode="quarter",
        data_as_of=AS_OF,
    )
    assert len(bank) == 1
    assert bank[0].period == date(2025, 12, 31)
    assert bank[0].period_type == "quarter"
    assert bank[0].ratios["npl"] == pytest.approx(0.6)
    assert bank[0].ratios["nim"] == pytest.approx(2.6)
    assert bank[0].ratios["cir"] == pytest.approx(34.8)
    assert bank[0].ratios["ldr"] == pytest.approx(100.1)
    assert bank[0].ratios["provisionCoverage"] == pytest.approx(257.2)
    assert bank[0].ratios["eps"] == pytest.approx(4214.0)
    assert bank[0].ratios["bvps"] == pytest.approx(26878.0)


def test_merge_preserves_ssi_annual_fills_missing_and_replaces_null_quarter() -> None:
    ssi_annual = RatioRecord(
        symbol="FPT",
        period=date(2025, 12, 31),
        period_type="annual",
        ratio_group="general",
        ratios={"roe": 28.5, "roic": 21.0, "pe": 17.2, "pb": None},
        source="ssi_statistics",
        data_as_of=date(2026, 11, 27),
    )
    ssi_null_q4 = RatioRecord(
        symbol="FPT",
        period=date(2025, 12, 31),
        period_type="quarter",
        ratio_group="general",
        ratios={"roe": None, "pe": None},
        source="ssi_statistics",
        data_as_of=date(2026, 11, 27),
    )
    tcbs_annual_2025 = RatioRecord(
        symbol="FPT",
        period=date(2025, 12, 31),
        period_type="annual",
        ratio_group="general",
        ratios={"roe": 28.3, "roic": None, "pe": 16.9, "pb": 4.3},
        source="tcbs",
        data_as_of=AS_OF,
    )
    tcbs_annual_2010 = RatioRecord(
        symbol="FPT",
        period=date(2010, 12, 31),
        period_type="annual",
        ratio_group="general",
        ratios={"roe": 35.8, "pe": 6.6},
        source="tcbs",
        data_as_of=AS_OF,
    )
    tcbs_q4_2025 = RatioRecord(
        symbol="FPT",
        period=date(2025, 12, 31),
        period_type="quarter",
        ratio_group="general",
        ratios={"roe": 28.3, "pe": 16.9, "pb": 4.3},
        source="tcbs",
        data_as_of=AS_OF,
    )

    to_upsert, merged = merge_ratio_records(
        [ssi_annual, ssi_null_q4],
        [tcbs_annual_2025, tcbs_annual_2010, tcbs_q4_2025],
        sector_by_ticker={"FPT": "Technology"},
    )
    by_key = {(r.period, r.period_type): r for r in merged}
    assert by_key[(date(2025, 12, 31), "annual")].ratios["roe"] == pytest.approx(28.5)
    assert by_key[(date(2025, 12, 31), "annual")].ratios["roic"] == pytest.approx(21.0)
    assert by_key[(date(2025, 12, 31), "annual")].ratios["pb"] == pytest.approx(4.3)
    assert by_key[(date(2025, 12, 31), "annual")].source == "ssi_statistics"
    assert by_key[(date(2010, 12, 31), "annual")].source == "tcbs"
    assert by_key[(date(2025, 12, 31), "quarter")].ratios["roe"] == pytest.approx(28.3)
    assert by_key[(date(2025, 12, 31), "quarter")].source == "tcbs"
    assert len(to_upsert) == 3


def test_merge_enriches_ttm_from_matching_tcbs_quarter() -> None:
    ssi_ttm = RatioRecord(
        symbol="VCB",
        period=date(2026, 9, 30),
        period_type="ttm",
        ratio_group="banks",
        ratios={"roe": 18.1, "roa": 1.6, "npl": 0.7, "pe": 10.2, "pb": 1.6},
        source="ssi_statistics",
        data_as_of=date(2026, 11, 27),
    )
    tcbs_q3 = RatioRecord(
        symbol="VCB",
        period=date(2026, 9, 30),
        period_type="quarter",
        ratio_group="banks",
        ratios={"roe": 17.5, "nim": 2.9, "cir": 31.6, "pe": 9.9, "eps": 4990.0},
        source="tcbs",
        data_as_of=AS_OF,
    )
    to_upsert, merged = merge_ratio_records(
        [ssi_ttm], [tcbs_q3], sector_by_ticker={"VCB": "Banks"}
    )
    by_key = {(r.period, r.period_type): r for r in merged}
    ttm = by_key[(date(2026, 9, 30), "ttm")]
    # Existing SSI TTM values are preserved; missing ratios are filled from TCBS quarter.
    assert ttm.ratios["roe"] == pytest.approx(18.1)
    assert ttm.ratios["pe"] == pytest.approx(10.2)
    assert ttm.ratios["nim"] == pytest.approx(2.9)
    assert ttm.ratios["cir"] == pytest.approx(31.6)
    assert ttm.ratios["eps"] == pytest.approx(4990.0)
    assert ttm.source == "ssi_statistics"
    assert len(to_upsert) == 2


def test_import_tcbs_cache_roundtrip_and_sector_stats(tmp_path: Path) -> None:
    engine = create_engine_for(f"sqlite:///{tmp_path / 'tcbs.db'}")
    create_all(engine)
    factory = create_session_factory(engine)
    try:
        with session_scope(factory) as session:
            store = V2Store(session)
            store.upsert_sectors(
                [
                    SectorMap(
                        ticker="VCB",
                        exchange="HOSE",
                        icb_level2_name="Banks",
                        icb_level2_code="8300",
                        source="ssi_statistics",
                        as_of=AS_OF,
                    )
                ]
            )

        cache_dir = tmp_path / "cache"
        cache_dir.mkdir()
        (cache_dir / "_tickers.json").write_text("[]", encoding="utf-8")
        (cache_dir / "VCB.json").write_text(
            json.dumps(
                {
                    "symbol": "VCB",
                    "is_bank": True,
                    "annual": [
                        {
                            "ticker": "VCB",
                            "quarter": 5,
                            "year": 2012,
                            "roe": 0.18,
                            "roa": 0.015,
                            "nonPerformingLoans": 0.02,
                            "priceToEarning": 12.0,
                            "priceToBook": 2.0,
                        }
                    ],
                    "quarter": [
                        {
                            "ticker": "VCB",
                            "quarter": 4,
                            "year": 2025,
                            "roe": 0.167,
                            "roa": 0.016,
                            "nonPerformingLoans": 0.006,
                            "priceToEarning": 13.5,
                            "priceToBook": 2.1,
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )

        summary = import_tcbs_cache(factory, cache_dir, data_as_of=AS_OF)
        assert summary["tcbs_parsed"] == 2
        assert summary["ratios_upserted"] == 2
        assert summary["sector_stats_upserted"] > 0

        with session_scope(factory) as session:
            store = V2Store(session)
            ratios = store.get_ratios("VCB")
            assert len(ratios) == 2
            stats = [
                s
                for s in store.list_sector_statistics()
                if s.sector == "Banks" and s.ratio == "roe"
            ]
            assert {(s.period, s.period_type) for s in stats} == {
                (date(2012, 12, 31), "annual"),
                (date(2025, 12, 31), "quarter"),
            }
    finally:
        engine.dispose()
