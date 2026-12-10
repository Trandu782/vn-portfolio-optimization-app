"""Unit tests for pure domain Fireant-style price range calculations."""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from core.risk.price_range import (
    PRICE_RANGE_WINDOWS,
    PriceRangeBar,
    classify_1d_status,
    compute_ticker_price_range,
    compute_window_range,
)


def _weekdays(start: date, count: int) -> list[date]:
    days: list[date] = []
    cursor = start
    while len(days) < count:
        if cursor.weekday() < 5:
            days.append(cursor)
        cursor += timedelta(days=1)
    return days


def test_window_constants_match_spec() -> None:
    assert PRICE_RANGE_WINDOWS == {"1d": 1, "1w": 5, "1m": 21, "1y": 252}


def test_compute_ticker_price_range_windows_and_position_math() -> None:
    days = _weekdays(date(2025, 1, 2), 260)
    bars = [
        PriceRangeBar(
            date=day,
            low=10_000.0 + idx * 50.0,
            high=10_200.0 + idx * 50.0,
            close=10_100.0 + idx * 50.0,
        )
        for idx, day in enumerate(days)
    ]
    # Latest bar (idx=259): low=22950, high=23150, close=23050. Prior close=23000.
    result = compute_ticker_price_range("FPT", bars, exchange="HOSE")

    assert result.symbol == "FPT"
    assert result.exchange == "HOSE"
    assert result.latest_date == days[-1]
    assert result.latest_close == pytest.approx(23_050.0)
    assert result.ref_price == pytest.approx(23_000.0)
    assert result.change_1d_pct == pytest.approx((23_050.0 - 23_000.0) / 23_000.0 * 100.0)
    assert result.price_status == "up"
    assert result.ceiling_price == pytest.approx(23_000.0 * 1.07)
    assert result.floor_price == pytest.approx(23_000.0 * 0.93)

    win_1d = result.windows["1d"]
    assert win_1d.sessions_used == 1
    assert win_1d.window_sessions == 1
    assert win_1d.low == pytest.approx(22_950.0)
    assert win_1d.high == pytest.approx(23_150.0)
    assert win_1d.position == pytest.approx(0.5)

    win_1w = result.windows["1w"]
    assert win_1w.sessions_used == 5
    assert win_1w.window_sessions == 5
    assert win_1w.low == pytest.approx(10_000.0 + 255 * 50.0)
    assert win_1w.high == pytest.approx(10_200.0 + 259 * 50.0)

    win_1m = result.windows["1m"]
    assert win_1m.sessions_used == 21
    assert win_1m.window_sessions == 21

    win_1y = result.windows["1y"]
    assert win_1y.sessions_used == 252
    assert win_1y.window_sessions == 252
    assert win_1y.start_date == days[8]
    assert win_1y.end_date == days[-1]
    assert win_1y.low == pytest.approx(10_000.0 + 8 * 50.0)
    assert win_1y.high == pytest.approx(10_200.0 + 259 * 50.0)


def test_low_equals_high_edge_case_has_no_nan() -> None:
    bars = [
        PriceRangeBar(date=date(2026, 12, 1), low=20_000.0, high=20_000.0, close=20_000.0),
        PriceRangeBar(date=date(2026, 12, 2), low=21_400.0, high=21_400.0, close=21_400.0),
    ]
    win = compute_window_range(bars[-1:], 1)
    assert win.low == 21_400.0
    assert win.high == 21_400.0
    assert win.position is None
    assert win.pct_above_low == 0.0
    assert win.pct_below_high == 0.0


def test_short_history_flags_sessions_used_less_than_window() -> None:
    bars = [
        PriceRangeBar(
            date=date(2026, 12, 1) + timedelta(days=i),
            low=10_000.0 + i * 100.0,
            high=10_500.0 + i * 100.0,
            close=10_200.0 + i * 100.0,
        )
        for i in range(10)
    ]
    res = compute_ticker_price_range("NEWBIE", bars, exchange="HNX")
    assert res.windows["1w"].sessions_used == 5
    assert res.windows["1m"].sessions_used == 10
    assert res.windows["1m"].window_sessions == 21
    assert res.windows["1y"].sessions_used == 10
    assert res.windows["1y"].window_sessions == 252


@pytest.mark.parametrize(
    ("exchange", "ref", "close", "expected_status", "limit"),
    [
        ("HOSE", 10_000.0, 10_700.0, "ceiling", 0.07),
        # Tick-rounded ceiling within 0.1% tolerance
        ("HOSE", 10_150.0, 10_850.0, "ceiling", 0.07),
        ("HOSE", 10_000.0, 9_300.0, "floor", 0.07),
        ("HOSE", 10_000.0, 10_000.0, "ref", 0.07),
        ("HOSE", 10_000.0, 10_200.0, "up", 0.07),
        ("HOSE", 10_000.0, 9_800.0, "down", 0.07),
        ("HNX", 10_000.0, 11_000.0, "ceiling", 0.10),
        ("HNX", 10_000.0, 10_800.0, "up", 0.10),
        ("HNX", 10_000.0, 9_000.0, "floor", 0.10),
        ("UPCOM", 10_000.0, 11_500.0, "ceiling", 0.15),
        ("UPCoM", 10_000.0, 8_500.0, "floor", 0.15),
        ("UPCOM", 10_000.0, 11_100.0, "up", 0.15),
    ],
)
def test_exchange_1d_status_classification(
    exchange: str,
    ref: float,
    close: float,
    expected_status: str,
    limit: float,
) -> None:
    status, ceiling, floor, pct = classify_1d_status(close, ref, exchange)
    assert status == expected_status
    assert ceiling == pytest.approx(ref * (1.0 + limit))
    assert floor == pytest.approx(ref * (1.0 - limit))
    assert pct == pytest.approx((close - ref) / ref * 100.0)


def test_single_bar_has_null_ref_and_status() -> None:
    res = compute_ticker_price_range(
        "ONE",
        [PriceRangeBar(date=date(2026, 12, 10), low=50_000.0, high=52_000.0, close=51_000.0)],
        exchange="HOSE",
    )
    assert res.latest_close == 51_000.0
    assert res.ref_price is None
    assert res.price_status is None
    assert res.change_1d_pct is None
    assert res.windows["1d"].position == pytest.approx(0.5)
