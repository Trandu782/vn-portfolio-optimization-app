"""Walk-forward (rolling or expanding) backtest method."""

from __future__ import annotations

import time
from collections.abc import Mapping, Sequence
from datetime import date
from typing import Any, Literal

import numpy as np
from pydantic import BaseModel, Field

from core.backtest._sim import (
    STRATEGY_GOALS,
    SURVIVORSHIP_BIAS_WARNING,
    RebalanceEvent,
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

MIN_OOS_DAYS = 20


class WalkForwardParams(BaseModel):
    """Parameters for rolling or expanding walk-forward backtesting."""

    window_type: Literal["rolling", "expanding"] = Field(
        default="rolling",
        description="Rolling uses the most recent L days; expanding uses all history up to t.",
    )
    lookback_days: int = Field(
        default=252,
        ge=60,
        le=756,
        description="Minimum estimation window length L in trading days.",
    )
    rebalance_days: int = Field(
        default=63,
        ge=5,
        le=252,
        description="Rebalance frequency H in trading days (e.g. 63 quarterly, 21 monthly).",
    )


@backtest_methods.register(
    id="walk_forward",
    name="Rolling Rebalance (Walk-Forward)",
    description=(
        "Periodically re-estimates optimal weights using only past data available up to "
        "each rebalance date, applying Vietnamese brokerage fees and sell tax."
    ),
    parameter_schema=WalkForwardParams,
)
class WalkForwardBacktest:
    """Rolling or expanding walk-forward backtest."""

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
        started = time.monotonic()
        clean_dates, clean_symbols = validate_backtest_inputs(dates, symbols, returns)
        parsed = WalkForwardParams.model_validate(params or {})

        total_days = len(clean_dates)
        lookback = parsed.lookback_days
        step = parsed.rebalance_days

        if total_days < lookback + MIN_OOS_DAYS:
            raise BacktestError(
                f"Walk-forward requires at least lookback_days + {MIN_OOS_DAYS} "
                f"({lookback + MIN_OOS_DAYS}) trading days; got {total_days}."
            )

        oos_start_idx = lookback
        oos_dates = clean_dates[oos_start_idx:]
        oos_returns = returns[oos_start_idx:]
        rf = float(user_settings.risk_free_rate)

        warnings: list[str] = [SURVIVORSHIP_BIAS_WARNING]
        rebalances_by_goal: dict[str, list[RebalanceEvent]] = {
            goal_id: [] for goal_id, _ in STRATEGY_GOALS
        }
        prev_weights: dict[str, Vector | None] = {goal_id: None for goal_id, _ in STRATEGY_GOALS}
        rebalance_dates: list[date] = []

        for t in range(oos_start_idx, total_days, step):
            if time.monotonic() - started > time_budget_seconds:
                raise BacktestError(
                    f"Walk-forward backtest exceeded the {time_budget_seconds:.1f}s "
                    "compute budget. Try a longer rebalance frequency or fewer tickers."
                )
            train_start = 0 if parsed.window_type == "expanding" else t - lookback
            window_slice = returns[train_start:t]
            oos_day_idx = t - oos_start_idx
            rebalance_dates.append(clean_dates[t])

            for goal_id, _ in STRATEGY_GOALS:
                weights, warn = solve_strategy_weights(
                    goal_id=goal_id,
                    window_returns=window_slice,
                    symbols=clean_symbols,
                    constraint_specs=constraint_specs,
                    risk_free_rate=rf,
                    sectors=sectors,
                    previous_weights=prev_weights[goal_id],
                )
                if warn:
                    warnings.append(warn)
                prev_weights[goal_id] = weights
                rebalances_by_goal[goal_id].append(
                    RebalanceEvent(day_index=oos_day_idx, weights=weights)
                )

        strategies: list[BacktestSeries] = []
        for goal_id, goal_label in STRATEGY_GOALS:
            strategies.append(
                simulate_oos_portfolio(
                    series_id=goal_id,
                    label=goal_label,
                    oos_dates=oos_dates,
                    oos_returns=oos_returns,
                    rebalances=rebalances_by_goal[goal_id],
                    user_settings=user_settings,
                    symbols=clean_symbols,
                    market_rules=market_rules,
                    trading_days=trading_days,
                )
            )

        n_assets = len(clean_symbols)
        bh_weights = np.full(n_assets, 1.0 / float(n_assets), dtype=np.float64)
        baselines: list[BacktestSeries] = [
            simulate_oos_portfolio(
                series_id="buy_and_hold_equal",
                label="Buy & Hold (1/N)",
                oos_dates=oos_dates,
                oos_returns=oos_returns,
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
                    benchmark_returns=benchmark_returns[oos_start_idx:],
                    benchmark_label=benchmark_label,
                    oos_dates=oos_dates,
                    risk_free_rate=rf,
                    trading_days=trading_days,
                )
            )

        return BacktestResult(
            method_id="walk_forward",
            method_name="Rolling Rebalance (Walk-Forward)",
            dates=oos_dates,
            oos_start=oos_dates[0],
            oos_end=oos_dates[-1],
            strategies=tuple(strategies),
            baselines=tuple(baselines),
            warnings=tuple(dict.fromkeys(warnings)),
            rebalance_dates=tuple(rebalance_dates),
            trading_days=trading_days,
        )
