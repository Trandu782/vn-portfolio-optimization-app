"""Tests for GET /api/v1/v2/fundamentals/{symbol}/statements."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date

import pytest
from fastapi.testclient import TestClient

import data as data_pkg
from app.main import create_app
from data.context import DataContext
from data.db.base import create_all, session_scope
from data.offline import StaticHttpClient
from data.settings import get_settings
from data.v2.precompute_schemas import StatementRecord
from data.v2.schemas import SectorMap
from data.v2.store import V2Store

TODAY = date(2026, 12, 10)


@pytest.fixture
def client(tmp_path, monkeypatch) -> Iterator[TestClient]:
    monkeypatch.setenv("VNOPT_DATABASE_URL", f"sqlite:///{tmp_path / 'stmt_api.db'}")
    monkeypatch.setenv("VNOPT_PROVIDER_ORDER", "kbs")
    get_settings.cache_clear()
    context = DataContext(
        get_settings(), http=StaticHttpClient({}), today_provider=lambda: TODAY
    )
    create_all(context.engine)
    data_pkg.set_context(context)

    with session_scope(context.session_factory) as session:
        store = V2Store(session)
        store.upsert_sectors(
            [
                SectorMap(
                    ticker="FPT",
                    exchange="HOSE",
                    icb_level2_name="Technology",
                    source="test",
                    as_of=TODAY,
                ),
                SectorMap(
                    ticker="VCB",
                    exchange="HOSE",
                    icb_level2_name="Banks",
                    source="test",
                    as_of=TODAY,
                ),
            ]
        )
        store.upsert_statements(
            [
                StatementRecord(
                    symbol="FPT",
                    statement_type="income_statement",
                    period=date(2024, 12, 31),
                    period_type="annual",
                    template_group="non_bank",
                    items={"revenue": 62_849.0, "shareHolderIncome": 7_850.0},
                    source="tcbs",
                    data_as_of=TODAY,
                ),
                StatementRecord(
                    symbol="FPT",
                    statement_type="income_statement",
                    period=date(2025, 12, 31),
                    period_type="annual",
                    template_group="non_bank",
                    items={
                        "revenue": 70_100.0,
                        "shareHolderIncome": 9_100.0,
                        "yearRevenueGrowth": 11.5,
                    },
                    source="tcbs",
                    data_as_of=TODAY,
                ),
                StatementRecord(
                    symbol="VCB",
                    statement_type="balance_sheet",
                    period=date(2026, 9, 30),
                    period_type="quarter",
                    template_group="bank",
                    items={"customerLoan": 1_350_000.0, "totalAsset": 1_900_000.0},
                    source="tcbs",
                    data_as_of=TODAY,
                ),
            ]
        )

    with TestClient(create_app()) as test_client:
        yield test_client
    data_pkg.set_context(None)
    get_settings.cache_clear()


def test_get_statements_returns_nonbank_template_and_ordered_periods(
    client: TestClient,
) -> None:
    resp = client.get(
        "/api/v1/v2/fundamentals/fpt/statements",
        params={"statement_type": "income_statement", "period_type": "annual", "limit": 5},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["symbol"] == "FPT"
    assert body["template_group"] == "non_bank"
    assert body["unit"] == "billion_vnd"
    assert [col["label"] for col in body["periods"]] == ["2024", "2025"]
    assert body["periods"][1]["values"]["revenue"] == pytest.approx(70_100.0)
    assert body["periods"][1]["yoy"]["revenue"] == pytest.approx(11.5)
    line_keys = [item["key"] for item in body["line_items"]]
    assert "revenue" in line_keys
    assert "ebitda" in line_keys


def test_get_statements_returns_bank_template(client: TestClient) -> None:
    resp = client.get(
        "/api/v1/v2/fundamentals/VCB/statements",
        params={"statement_type": "balance_sheet", "period_type": "quarter"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["template_group"] == "bank"
    assert [col["label"] for col in body["periods"]] == ["Q3/26"]
    line_keys = [item["key"] for item in body["line_items"]]
    assert "customerLoan" in line_keys
    assert "deposit" in line_keys


def test_get_statements_returns_404_when_missing_and_422_on_bad_params(
    client: TestClient,
) -> None:
    missing = client.get("/api/v1/v2/fundamentals/UNKNOWN/statements")
    assert missing.status_code == 404

    bad_type = client.get(
        "/api/v1/v2/fundamentals/FPT/statements",
        params={"statement_type": "invalid"},
    )
    assert bad_type.status_code == 422
