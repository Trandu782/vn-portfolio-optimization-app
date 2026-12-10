"""Pure domain calculations for Fireant-style multi-window price range bars.

No web, DB, or network imports. All inputs are adjusted daily OHLC bars
ordered chronologically; outputs give each window's ``low``, ``high``,
``close``, normalized ``position`` (0.0..1.0), distances to low/high (0..100%),
and 1D VN-exchange reference / ceiling / floor / status metadata.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from core.market_rules import EXCHANGE_RULES, ExchangeRules

PriceRangeWindowKey = Literal["1d", "1w", "1m", "1y"]
PriceStatus = Literal["ceiling", "up", "ref", "down", "floor"]

#: Fixed trading-session window lengths anchored at each ticker's latest session.
PRICE_RANGE_WINDOWS: dict[PriceRangeWindowKey, int] = {
    "1d": 1,
    "1w": 5,
    "1m": 21,
    "1y": 252,
}

#: Relative tolerance (0.1%) when classifying ceiling/floor hits to account for
#: Vietnamese exchange tick-size rounding on calculated ceiling/floor prices.
_LIMIT_TOLERANCE = Decimal("0.001")
_FLAT_REL_TOLERANCE = 1e-6


class PriceRangeBar(BaseModel):
    """Minimal adjusted daily bar needed for price-range calculations."""

    model_config = ConfigDict(frozen=True)

    date: date
    high: float
    low: float
    close: float


class PriceRangeWindow(BaseModel):
    """Range summary over one trailing trading-session window."""

    model_config = ConfigDict(frozen=True)

    low: float
    high: float
    close: float
    position: float | None = Field(
        default=None,
        description="Normalized position in [0.0, 1.0], or null when high == low.",
    )
    pct_above_low: float = Field(
        default=0.0,
        description="Percentage above window low on a 0-100 scale.",
    )
    pct_below_high: float = Field(
        default=0.0,
        description="Percentage below window high on a 0-100 scale.",
    )
    sessions_used: int
    window_sessions: int
    start_date: date
    end_date: date


class TickerPriceRange(BaseModel):
    """Latest close, 1D reference/limits/status, and 1D/1W/1M/1Y price ranges."""

    model_config = ConfigDict(frozen=True)

    symbol: str
    exchange: str | None = None
    latest_date: date | None = None
    latest_close: float | None = None
    ref_price: float | None = None
    ceiling_price: float | None = None
    floor_price: float | None = None
    change_1d_pct: float | None = Field(
        default=None,
        description="1D percentage change vs prior close on a 0-100 scale.",
    )
    price_status: PriceStatus | None = None
    windows: dict[PriceRangeWindowKey, PriceRangeWindow] = Field(default_factory=dict)


def exchange_rule_for(exchange: str | None) -> ExchangeRules:
    """Return exchange rules for ``exchange`` (case-insensitive; defaults to HOSE)."""
    if exchange:
        wanted = exchange.strip().upper()
        for code, rule in EXCHANGE_RULES.items():
            if code.upper() == wanted:
                return rule
    return EXCHANGE_RULES["HOSE"]


def classify_1d_status(
    close: float,
    ref_price: float | None,
    exchange: str | None = None,
) -> tuple[PriceStatus | None, float | None, float | None, float | None]:
    """Compute 1D status, ceiling, floor, and % change relative to ``ref_price``.

    Returns ``(price_status, ceiling_price, floor_price, change_1d_pct)``.
    When ``ref_price`` is missing or non-positive, returns all ``None``.
    """
    if (
        ref_price is None
        or not math.isfinite(ref_price)
        or ref_price <= 0.0
        or not math.isfinite(close)
    ):
        return None, None, None, None

    rule = exchange_rule_for(exchange)
    ref_dec = Decimal(str(ref_price))
    limit = rule.daily_price_limit

    ceiling_dec = ref_dec * (Decimal("1") + limit)
    floor_dec = ref_dec * (Decimal("1") - limit)
    ceiling_threshold = float(ceiling_dec * (Decimal("1") - _LIMIT_TOLERANCE))
    floor_threshold = float(floor_dec * (Decimal("1") + _LIMIT_TOLERANCE))

    ceiling_price = float(round(ceiling_dec, 2))
    floor_price = float(round(floor_dec, 2))
    change_1d_pct = (close - ref_price) / ref_price * 100.0

    if close >= ceiling_threshold:
        status: PriceStatus = "ceiling"
    elif close <= floor_threshold:
        status = "floor"
    elif abs(close - ref_price) <= ref_price * _FLAT_REL_TOLERANCE:
        status = "ref"
    elif close > ref_price:
        status = "up"
    else:
        status = "down"

    return status, ceiling_price, floor_price, change_1d_pct


def compute_window_range(
    bars: Sequence[PriceRangeBar],
    window_sessions: int,
) -> PriceRangeWindow:
    """Compute range statistics over the trailing ``window_sessions`` of ``bars``.

    Assumes ``bars`` is non-empty and sorted oldest -> newest.
    """
    if not bars:
        raise ValueError("bars must not be empty")
    if window_sessions <= 0:
        raise ValueError("window_sessions must be positive")

    sliced = bars[-window_sessions:]
    lows: list[float] = []
    highs: list[float] = []
    for bar in sliced:
        close = bar.close
        bar_low = bar.low if math.isfinite(bar.low) and bar.low > 0.0 else close
        bar_high = bar.high if math.isfinite(bar.high) and bar.high > 0.0 else close
        lows.append(min(bar_low, bar_high, close))
        highs.append(max(bar_low, bar_high, close))

    window_low = min(lows)
    window_high = max(highs)
    latest_close = sliced[-1].close

    if window_high <= window_low:
        position: float | None = None
        pct_above_low = 0.0
        pct_below_high = 0.0
    else:
        raw_pos = (latest_close - window_low) / (window_high - window_low)
        position = min(1.0, max(0.0, raw_pos))
        pct_above_low = (
            (latest_close - window_low) / window_low * 100.0
            if window_low > 0.0
            else 0.0
        )
        pct_below_high = (
            (window_high - latest_close) / window_high * 100.0
            if window_high > 0.0
            else 0.0
        )

    return PriceRangeWindow(
        low=window_low,
        high=window_high,
        close=latest_close,
        position=position,
        pct_above_low=max(0.0, pct_above_low),
        pct_below_high=max(0.0, pct_below_high),
        sessions_used=len(sliced),
        window_sessions=window_sessions,
        start_date=sliced[0].date,
        end_date=sliced[-1].date,
    )


def compute_ticker_price_range(
    symbol: str,
    bars: Sequence[PriceRangeBar],
    *,
    exchange: str | None = None,
) -> TickerPriceRange:
    """Compute 1D/1W/1M/1Y price ranges and 1D exchange status for one ticker."""
    code = symbol.strip().upper()
    by_date: dict[date, PriceRangeBar] = {}
    for bar in bars:
        if math.isfinite(bar.close) and bar.close > 0.0:
            by_date[bar.date] = bar
    if not by_date:
        return TickerPriceRange(symbol=code, exchange=exchange)

    ordered = [by_date[day] for day in sorted(by_date)]
    latest = ordered[-1]
    ref_price = ordered[-2].close if len(ordered) >= 2 else None
    status, ceiling_price, floor_price, change_1d_pct = classify_1d_status(
        latest.close, ref_price, exchange
    )
    windows: dict[PriceRangeWindowKey, PriceRangeWindow] = {
        key: compute_window_range(ordered, n_sessions)
        for key, n_sessions in PRICE_RANGE_WINDOWS.items()
    }

    return TickerPriceRange(
        symbol=code,
        exchange=exchange,
        latest_date=latest.date,
        latest_close=latest.close,
        ref_price=ref_price,
        ceiling_price=ceiling_price,
        floor_price=floor_price,
        change_1d_pct=change_1d_pct,
        price_status=status,
        windows=windows,
    )


__all__ = [
    "PRICE_RANGE_WINDOWS",
    "PriceRangeBar",
    "PriceRangeWindow",
    "PriceRangeWindowKey",
    "PriceStatus",
    "TickerPriceRange",
    "classify_1d_status",
    "compute_ticker_price_range",
    "compute_window_range",
    "exchange_rule_for",
]
