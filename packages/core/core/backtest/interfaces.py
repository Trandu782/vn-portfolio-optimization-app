"""Interfaces, registry, and immutable result types for out-of-sample backtesting."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Protocol

import numpy as np
from numpy.typing import NDArray

from core.market_rules import DEFAULT_MARKET_RULES, MarketRules
from core.optimize.interfaces import ConstraintSpec
from core.registry import Registry
from core.settings import UserSettings

type Matrix = NDArray[np.float64]
type Vector = NDArray[np.float64]

DEFAULT_TRADING_DAYS = 252
MIN_ELIGIBLE_OBSERVATIONS = 60
DEFAULT_TIME_BUDGET_SECONDS = 15.0


class BacktestError(ValueError):
    """Raised when a backtest cannot run due to invalid window or input constraints."""


@dataclass(frozen=True)
class BacktestMetrics:
    """Summary performance and cost metrics for one backtest series."""

    cagr: float
    annualized_volatility: float
    sharpe: float
    max_drawdown: float
    annual_turnover: float
    total_cost_drag: float
    in_sample_sharpe: float | None = None
    in_sample_cagr: float | None = None


@dataclass(frozen=True)
class WeightSnapshot:
    """Target portfolio weights applied on one rebalance date."""

    date: date
    weights: Mapping[str, float]


@dataclass(frozen=True)
class BacktestSeries:
    """Aligned gross and net equity/drawdown curves and summary metrics for one strategy."""

    id: str
    label: str
    dates: tuple[date, ...]
    gross_growth: tuple[float, ...]
    net_growth: tuple[float, ...]
    gross_drawdown: tuple[float, ...]
    net_drawdown: tuple[float, ...]
    gross_metrics: BacktestMetrics
    net_metrics: BacktestMetrics
    weight_snapshots: tuple[WeightSnapshot, ...] = ()
    average_weights: Mapping[str, float] = field(default_factory=dict)


@dataclass(frozen=True)
class BacktestResult:
    """Complete out-of-sample backtest result across strategies and baselines."""

    method_id: str
    method_name: str
    dates: tuple[date, ...]
    oos_start: date
    oos_end: date
    strategies: tuple[BacktestSeries, ...]
    baselines: tuple[BacktestSeries, ...]
    warnings: tuple[str, ...]
    rebalance_dates: tuple[date, ...]
    trading_days: int = DEFAULT_TRADING_DAYS


@dataclass(frozen=True)
class BootstrapBandSeries:
    """Percentile growth-of-100 bands for the selected portfolio vs equal-weight median."""

    days: tuple[int, ...]
    p5: tuple[float, ...]
    p25: tuple[float, ...]
    p50: tuple[float, ...]
    p75: tuple[float, ...]
    p95: tuple[float, ...]
    equal_weight_p50: tuple[float, ...]


@dataclass(frozen=True)
class BootstrapStatSummary:
    """5th, 50th, and 95th percentile summary for one distribution metric."""

    p5: float
    p50: float
    p95: float


@dataclass(frozen=True)
class BootstrapResult:
    """Stationary block bootstrap resampling result."""

    method_id: str
    method_name: str
    num_paths: int
    expected_block_length: int
    horizon_days: int
    seed: int | None
    growth_bands: BootstrapBandSeries
    sharpe: BootstrapStatSummary
    cagr: BootstrapStatSummary
    volatility: BootstrapStatSummary
    max_drawdown: BootstrapStatSummary
    win_rate_vs_equal_weight: float
    warnings: tuple[str, ...]
    symbols: tuple[str, ...] = ()
    target_weights: Mapping[str, float] = field(default_factory=dict)
    equal_weights: Mapping[str, float] = field(default_factory=dict)


class BacktestMethod(Protocol):
    """Protocol implemented by every registered backtest method."""

    def run(
        self,
        *,
        dates: Sequence[date],
        symbols: Sequence[str],
        returns: Matrix,
        constraint_specs: Sequence[ConstraintSpec],
        user_settings: UserSettings,
        sectors: Mapping[str, str] | None = None,
        benchmark_returns: Vector | None = None,
        benchmark_label: str = "VNINDEX",
        params: dict[str, Any] | None = None,
        market_rules: MarketRules = DEFAULT_MARKET_RULES,
        trading_days: int = DEFAULT_TRADING_DAYS,
        time_budget_seconds: float = DEFAULT_TIME_BUDGET_SECONDS,
    ) -> BacktestResult: ...


backtest_methods: Registry[BacktestMethod] = Registry()
