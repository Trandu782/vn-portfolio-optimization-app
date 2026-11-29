"""Chronological train/test split backtest method."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import date
from typing import Any

import numpy as np
from pydantic import BaseModel, Field

from core.backtest._sim import (
    STRATEGY_GOALS,
    SURVIVORSHIP_BIAS_WARNING,
    RebalanceEvent,
    in_sample_stats,
    simulate_benchmark_series,
    simulate_oos_portfolio,
    solve_strategy_weights,
    validate_backtest_inputs,
)
from core.backtest.interfaces import (
    DEFAULT_TIME_BUDGET_SECONDS,
    DEFAULT_TRADING_DAYS,
    BacktestError,
    BacktestResult,
    BacktestSeries,
    Matrix,
    Vector,
    backtest_methods,
)
from core.market_rules import DEFAULT_MARKET_RULES, MarketRules
from core.optimize.interfaces import ConstraintSpec
from core.settings import UserSettings

MIN_TRAIN_DAYS = 60
MIN_TEST_DAYS = 20


class ChronologicalSplitParams(BaseModel):
    """Parameters for the chronological train/test split."""

    train_ratio: float = Field(
        default=0.70,
        ge=0.50,
        le=0.90,
        description="Fraction of the timeline used to estimate weights (first 50%-90%).",
    )


@backtest_methods.register(
    id="chronological_split",
    name="Train / Test Split (Chronological)",
    description=(
        "Splits the timeline in chronological order (e.g. first 70% to fit weights, "
        "last 30% to evaluate out-of-sample performance)."
    ),
    parameter_schema=ChronologicalSplitParams,
)
class ChronologicalSplitBacktest:
    """Fit weights on the first ``train_ratio`` of dates, then freeze and test on the rest."""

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
    ) -> BacktestResult:
        del time_budget_seconds
        clean_dates, clean_symbols = validate_backtest_inputs(dates, symbols, returns)
        parsed = ChronologicalSplitParams.model_validate(params or {})

        total_days = len(clean_dates)
        split_idx = round(total_days * parsed.train_ratio)
        test_days = total_days - split_idx

        if split_idx < MIN_TRAIN_DAYS or test_days < MIN_TEST_DAYS:
            raise BacktestError(
                f"Chronological split requires at least {MIN_TRAIN_DAYS} training days and "
                f"{MIN_TEST_DAYS} test days (got {split_idx} train, {test_days} test)."
            )

        train_returns = returns[:split_idx]
        test_returns = returns[split_idx:]
        oos_dates = clean_dates[split_idx:]

        warnings: list[str] = [SURVIVORSHIP_BIAS_WARNING]
        strategies: list[BacktestSeries] = []
        rf = float(user_settings.risk_free_rate)

        for goal_id, goal_label in STRATEGY_GOALS:
            weights, warn = solve_strategy_weights(
                goal_id=goal_id,
                window_returns=train_returns,
                symbols=clean_symbols,
                constraint_specs=constraint_specs,
                risk_free_rate=rf,
                sectors=sectors,
            )
            if warn:
                warnings.append(warn)
            is_sharpe, is_cagr = in_sample_stats(
                train_returns=train_returns,
                weights=weights,
                risk_free_rate=rf,
                trading_days=trading_days,
            )
            series = simulate_oos_portfolio(
                series_id=goal_id,
                label=goal_label,
                oos_dates=oos_dates,
                oos_returns=test_returns,
                rebalances=[RebalanceEvent(day_index=0, weights=weights)],
                user_settings=user_settings,
                symbols=clean_symbols,
                market_rules=market_rules,
                trading_days=trading_days,
                in_sample_sharpe=is_sharpe,
                in_sample_cagr=is_cagr,
            )
            strategies.append(series)

        # Baselines: Buy-and-Hold 1/N + Benchmark
        n_assets = len(clean_symbols)
        bh_weights = np.full(n_assets, 1.0 / float(n_assets), dtype=np.float64)
        baselines: list[BacktestSeries] = [
            simulate_oos_portfolio(
                series_id="buy_and_hold_equal",
                label="Buy & Hold (1/N)",
                oos_dates=oos_dates,
                oos_returns=test_returns,
                rebalances=[RebalanceEvent(day_index=0, weights=bh_weights)],
                user_settings=user_settings,
                symbols=clean_symbols,
                market_rules=market_rules,
                trading_days=trading_days,
            )
        ]

        if benchmark_returns is not None and benchmark_returns.size == total_days:
            baselines.append(
                simulate_benchmark_series(
                    benchmark_returns=benchmark_returns[split_idx:],
                    benchmark_label=benchmark_label,
                    oos_dates=oos_dates,
                    risk_free_rate=rf,
                    trading_days=trading_days,
                )
            )

        return BacktestResult(
            method_id="chronological_split",
            method_name="Train / Test Split (Chronological)",
            dates=oos_dates,
            oos_start=oos_dates[0],
            oos_end=oos_dates[-1],
            strategies=tuple(strategies),
            baselines=tuple(baselines),
            warnings=tuple(dict.fromkeys(warnings)),
            rebalance_dates=(oos_dates[0],),
            trading_days=trading_days,
        )
