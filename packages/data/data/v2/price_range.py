"""Read-side V2 service computing 1D/1W/1M/1Y price ranges for selected tickers."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session, sessionmaker

from core.risk.price_range import (
    PRICE_RANGE_WINDOWS,
    TickerPriceRange,
    compute_ticker_price_range,
)
from data.db.base import session_scope
from data.v2.store import V2Store

#: 1Y window (252 sessions) + 1 prior session for 1D reference price.
_FETCH_SESSIONS = PRICE_RANGE_WINDOWS["1y"] + 1


class PriceRangeResponse(BaseModel):
    """Multi-window price range response for up to 50 requested tickers."""

    model_config = ConfigDict(frozen=True)

    as_of: date | None = None
    items: list[TickerPriceRange] = Field(default_factory=list)
    missing: list[str] = Field(default_factory=list)


class PriceRangeService:
    """Compute Fireant-style 1D/1W/1M/1Y price ranges from ``v2_daily_prices``."""

    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._session_factory = session_factory

    def get_ranges(self, symbols: Sequence[str]) -> PriceRangeResponse:
        """Compute price ranges anchored at each symbol's latest stored bar."""
        ordered_symbols = list(
            dict.fromkeys(
                sym.strip().upper() for sym in symbols if isinstance(sym, str) and sym.strip()
            )
        )
        if not ordered_symbols:
            return PriceRangeResponse()

        with session_scope(self._session_factory) as session:
            store = V2Store(session)
            bars_by_symbol, exchanges = store.get_recent_price_range_bars(
                ordered_symbols, sessions=_FETCH_SESSIONS
            )

        items: list[TickerPriceRange] = []
        missing: list[str] = []
        latest_dates: list[date] = []

        for code in ordered_symbols:
            bars = bars_by_symbol.get(code)
            if not bars:
                missing.append(code)
                continue
            item = compute_ticker_price_range(
                code, bars, exchange=exchanges.get(code)
            )
            if item.latest_date is None:
                missing.append(code)
                continue
            latest_dates.append(item.latest_date)
            items.append(item)

        as_of = max(latest_dates) if latest_dates else None
        return PriceRangeResponse(as_of=as_of, items=items, missing=missing)


__all__ = ["PriceRangeResponse", "PriceRangeService"]
