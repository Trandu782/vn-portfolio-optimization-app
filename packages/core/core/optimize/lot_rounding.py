"""Lot rounding: turn portfolio weights into integer lots and residual cash.

Vietnamese exchanges trade in whole lots (100 shares today), so a weight vector
must be converted to integer lots before it becomes an order.

The conversion runs in two passes:

1. **Floor pass.** Each position is floored to the nearest whole lot, so a rounded
   position can never exceed its target value and therefore can never breach a
   ``max_weight`` cap. A small position can floor to zero shares, which only ever
   reduces the number of holdings. Every remainder is accumulated in ``invested``.
2. **Residual reallocation pass.** The leftover cash (``capital - invested``) is
   redeployed greedily, one lot at a time, to the position whose squared weight
   error (L2 tracking error ``sum((value_i / capital - weight_i) ** 2)``) drops the
   most. Adding one lot to ``i`` only helps when its target value is more than half
   a lot above the value already held (``delta < 0`` strictly iff
   ``target_value - value_i > 0.5 * unit``), so the pass never piles cash into a
   position that has already reached or overshot its target. It adds a lot only
   when that lot fits in the remaining cash, so ``invested`` never exceeds
   ``capital``. Candidates are ranked by the L2 improvement and tie-broken by the
   largest outstanding deficit then the smallest symbol, keeping the result
   deterministic.

The money still left over after both passes is reported as residual cash.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass


@dataclass(frozen=True)
class LotRoundingResult:
    """Integer lots, whole shares, invested value and leftover cash per symbol."""

    lots: Mapping[str, int]
    shares: Mapping[str, int]
    values: Mapping[str, float]
    residual_cash: int


def round_to_lots(
    weights: Mapping[str, float],
    prices: Mapping[str, float],
    capital: float,
    lot_sizes: Mapping[str, int],
) -> LotRoundingResult:
    """Convert ``weights`` over ``capital`` into whole lots at ``prices``.

    Positions are floored to whole lots first, then the leftover cash is
    redeployed one lot at a time to the position whose squared weight error
    improves the most (see the module docstring). A rounded position can never
    exceed its target on the floor pass and the reallocation pass never invests
    more than ``capital``.

    Args:
        weights: Target weight per symbol (fractions of ``capital``).
        prices: Price per share in VND; a missing or non-positive price yields 0.
        capital: Investable capital in VND.
        lot_sizes: Lot size per symbol; a missing or non-positive lot yields 0.

    Returns:
        A :class:`LotRoundingResult`. ``residual_cash`` is the whole-VND amount
        that could not be deployed into whole lots.
    """
    lots: dict[str, int] = {}
    shares: dict[str, int] = {}
    values: dict[str, float] = {}
    invested = 0.0

    # Pass 1: floor every position to a whole lot.
    for symbol, weight in weights.items():
        price = prices.get(symbol)
        lot_size = lot_sizes.get(symbol, 0)
        target_value = max(0.0, weight) * capital
        if price is None or price <= 0.0 or lot_size <= 0 or target_value <= 0.0:
            lots[symbol] = 0
            shares[symbol] = 0
            values[symbol] = 0.0
            continue
        unit = price * float(lot_size)
        count = math.floor(target_value / unit)
        # Guard against floating-point overshoot so the value never exceeds target.
        while count > 0 and count * unit > target_value:
            count -= 1
        value = float(count) * unit
        lots[symbol] = count
        shares[symbol] = count * lot_size
        values[symbol] = value
        invested += value

    # Pass 2: redeploy the residual cash to minimise squared weight error.
    if capital > 0.0:
        while True:
            remaining = capital - invested
            if remaining <= 0.0:
                break
            best_symbol: str | None = None
            best_key: tuple[float, float, str] | None = None
            for symbol, weight in weights.items():
                if weight <= 0.0:
                    continue
                price = prices.get(symbol)
                lot_size = lot_sizes.get(symbol, 0)
                if price is None or price <= 0.0 or lot_size <= 0:
                    continue
                unit = price * float(lot_size)
                if unit > remaining + 1e-9:
                    continue
                dw = unit / capital
                delta = dw * (2.0 * (values[symbol] / capital - weight) + dw)
                # delta < 0 iff the target is more than half a lot above the value.
                if delta >= -1e-12:
                    continue
                deficit = max(0.0, weight) * capital - values[symbol]
                # Rank by the biggest L2 drop, then the largest deficit, then symbol.
                key = (delta, -deficit, symbol)
                if best_key is None or key < best_key:
                    best_key = key
                    best_symbol = symbol
            if best_symbol is None:
                break
            lot_size = lot_sizes[best_symbol]
            unit = float(prices[best_symbol]) * float(lot_size)
            lots[best_symbol] += 1
            shares[best_symbol] += lot_size
            values[best_symbol] += unit
            invested += unit

    residual_cash = round(capital - invested)
    if residual_cash < 0:
        residual_cash = 0
    return LotRoundingResult(
        lots=lots, shares=shares, values=values, residual_cash=residual_cash
    )
