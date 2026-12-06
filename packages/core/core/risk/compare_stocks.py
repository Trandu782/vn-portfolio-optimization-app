"""Per-stock vs benchmark comparison analytics (pure numpy, deterministic)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date

import numpy as np

from core.risk._math import annualized_volatility, beta, mean_return, portfolio_returns
from core.risk.interfaces import DEFAULT_TRADING_DAYS, Matrix, Performance, Vector
from core.risk.performance import compute_performance
from core.risk.sharpe import sharpe_ratio


@dataclass(frozen=True)
class StockComparisonItem:
    """Performance and risk summary for a single stock relative to a benchmark."""

    symbol: str
    performance: Performance
    volatility: float
    sharpe: float | None
    beta: float | None
    excess_return: float


@dataclass(frozen=True)
class StockComparisonReport:
    """Comparison of selected stocks against a benchmark and equal-weight basket."""

    dates: tuple[date, ...]
    benchmark_performance: Performance
    equal_weight_performance: Performance
    stocks: tuple[StockComparisonItem, ...]


def compute_stock_comparisons(
    *,
    symbols: Sequence[str],
    dates: Sequence[date],
    returns: Matrix,
    benchmark_returns: Vector,
    risk_free_rate: float,
    trading_days: int = DEFAULT_TRADING_DAYS,
) -> StockComparisonReport:
    """Compute growth, excess return, volatility, Sharpe, and beta per stock."""
    codes = tuple(symbols)
    if not codes:
        raise ValueError("provide at least one symbol")
    if trading_days <= 0:
        raise ValueError("trading_days must be greater than zero")

    matrix = np.asarray(returns, dtype=np.float64)
    if matrix.ndim != 2 or matrix.shape[1] != len(codes):
        raise ValueError("the returns matrix must have one column per symbol")
    if matrix.shape[0] != len(dates):
        raise ValueError("dates must have one entry per returns row")

    benchmark_vec = np.asarray(benchmark_returns, dtype=np.float64)
    if benchmark_vec.shape != (matrix.shape[0],):
        raise ValueError("benchmark returns must have one value per returns row")

    date_tuple = tuple(dates)
    benchmark_perf = compute_performance(benchmark_vec, date_tuple, trading_days)
    eq_weights = np.full(len(codes), 1.0 / float(len(codes)), dtype=np.float64)
    equal_weight_perf = compute_performance(
        portfolio_returns(matrix, eq_weights), date_tuple, trading_days
    )

    items: list[StockComparisonItem] = []
    for idx, code in enumerate(codes):
        col = matrix[:, idx]
        perf = compute_performance(col, date_tuple, trading_days)
        vol = annualized_volatility(col, trading_days)
        stock_sharpe = (
            sharpe_ratio(mean_return(col, trading_days), vol, risk_free_rate)
            if vol > 0.0
            else None
        )
        try:
            stock_beta: float | None = beta(col, benchmark_vec)
        except ValueError:
            stock_beta = None

        items.append(
            StockComparisonItem(
                symbol=code,
                performance=perf,
                volatility=vol,
                sharpe=stock_sharpe,
                beta=stock_beta,
                excess_return=perf.total_return - benchmark_perf.total_return,
            )
        )

    return StockComparisonReport(
        dates=date_tuple,
        benchmark_performance=benchmark_perf,
        equal_weight_performance=equal_weight_perf,
        stocks=tuple(items),
    )


__all__ = [
    "StockComparisonItem",
    "StockComparisonReport",
    "compute_stock_comparisons",
]
