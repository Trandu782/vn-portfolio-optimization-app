"""Shared simulation, optimization, and cost-accounting helpers for backtesting."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date

import numpy as np

from core.backtest.interfaces import (
    DEFAULT_TRADING_DAYS,
    MIN_ELIGIBLE_OBSERVATIONS,
    BacktestError,
    BacktestMetrics,
    BacktestSeries,
    Matrix,
    Vector,
    WeightSnapshot,
)
from core.market_rules import DEFAULT_MARKET_RULES, MarketRules
from core.optimize.interfaces import (
    DEFAULT_COVARIANCE_ESTIMATOR,
    DEFAULT_RETURN_ESTIMATOR,
    DEFAULT_SOLVER,
    ConstraintSpec,
    OptimizeContext,
    build_constraints,
    build_covariance_estimator,
    build_objective,
    build_return_estimator,
    build_solver,
)
from core.risk._math import annualized_volatility, drawdown_series, mean_return
from core.settings import UserSettings

STRATEGY_GOALS: tuple[tuple[str, str], ...] = (
    ("min_variance", "Min Variance"),
    ("max_sharpe", "Max Sharpe"),
    ("equal_weight", "Rebalanced Equal Weight (1/N)"),
)

SURVIVORSHIP_BIAS_WARNING = (
    "Survivorship bias notice: universe membership and filters were evaluated once "
    "over the selected [start, end] window, so delisted or later-excluded tickers "
    "are not represented."
)


@dataclass(frozen=True)
class RebalanceEvent:
    """Target weights applied at the start of an OOS day index."""

    day_index: int
    weights: Vector


def validate_backtest_inputs(
    dates: Sequence[date],
    symbols: Sequence[str],
    returns: Matrix,
) -> tuple[tuple[date, ...], tuple[str, ...]]:
    """Validate aligned dates, symbols, and returns matrix shape."""
    clean_dates = tuple(dates)
    clean_symbols = tuple(s.strip().upper() for s in symbols)
    if not clean_symbols:
        raise BacktestError("Provide at least one symbol to backtest.")
    if (
        returns.ndim != 2
        or returns.shape[0] != len(clean_dates)
        or returns.shape[1] != len(clean_symbols)
    ):
        raise BacktestError(
            "Returns matrix shape must match (len(dates), len(symbols))."
        )
    if len(clean_dates) < 2:
        raise BacktestError("Need at least two return observations to backtest.")
    return clean_dates, clean_symbols


def weights_dict(
    symbols: Sequence[str],
    vector: Vector,
    *,
    dust_threshold: float = 1e-6,
) -> dict[str, float]:
    """Convert weight vector to {symbol: weight}, zeroing dust below ``dust_threshold``."""
    cleaned: list[float] = []
    for raw in vector:
        val = float(raw)
        cleaned.append(0.0 if abs(val) < dust_threshold or val <= 0.0 else val)
    total = sum(cleaned)
    if total > 0.0:
        cleaned = [val / total if val > 0.0 else 0.0 for val in cleaned]
    return {sym: cleaned[idx] for idx, sym in enumerate(symbols)}


def compute_average_weights(
    symbols: Sequence[str],
    snapshots: Sequence[WeightSnapshot],
) -> dict[str, float]:
    """Compute the simple mean target weight across all ``snapshots`` per symbol."""
    if not snapshots:
        return {}
    n = float(len(snapshots))
    return {
        sym: sum(float(snap.weights.get(sym, 0.0)) for snap in snapshots) / n
        for sym in symbols
    }


def feasible_equal_weight(eligible_mask: Sequence[bool] | np.ndarray) -> Vector:
    """Return equal weights across eligible symbols (or uniform if none)."""
    mask = np.asarray(eligible_mask, dtype=bool)
    n_assets = mask.size
    count = int(mask.sum())
    if count == 0:
        return np.full(n_assets, 1.0 / float(n_assets), dtype=np.float64)
    weights = np.zeros(n_assets, dtype=np.float64)
    weights[mask] = 1.0 / float(count)
    return weights


def solve_strategy_weights(
    *,
    goal_id: str,
    window_returns: Matrix,
    symbols: Sequence[str],
    constraint_specs: Sequence[ConstraintSpec],
    risk_free_rate: float,
    sectors: Mapping[str, str] | None = None,
    previous_weights: Vector | None = None,
    min_observations: int = MIN_ELIGIBLE_OBSERVATIONS,
) -> tuple[Vector, str | None]:
    """Solve continuous portfolio weights on ``window_returns`` for ``goal_id``.

    Symbols with fewer than ``min_observations`` finite returns in the window are
    held at ``0.0`` weight. If solving fails or constraints are infeasible, falls
    back to ``previous_weights`` (if provided) or feasible equal weight and
    returns a warning message.
    """
    n_assets = len(symbols)
    finite_counts = np.isfinite(window_returns).sum(axis=0)
    col_std = np.zeros(n_assets, dtype=np.float64)
    for idx in range(n_assets):
        col_vals = window_returns[:, idx]
        finite_vals = col_vals[np.isfinite(col_vals)]
        if finite_vals.size >= 2:
            col_std[idx] = float(np.std(finite_vals, ddof=1))

    has_history = finite_counts >= min_observations
    has_variance = np.isfinite(col_std) & (col_std > 1e-8)
    eligible = has_history & has_variance
    flat_tickers = [
        symbols[i] for i in range(n_assets) if bool(has_history[i]) and not bool(has_variance[i])
    ]
    flat_warning = (
        f"Excluded flat/zero-variance ticker(s) from sub-window solve: {', '.join(flat_tickers)}."
        if flat_tickers
        else None
    )
    eligible_indices = np.flatnonzero(eligible)

    if eligible_indices.size == 0:
        fallback = (
            previous_weights.copy()
            if previous_weights is not None and previous_weights.size == n_assets
            else np.full(n_assets, 1.0 / float(n_assets), dtype=np.float64)
        )
        msg = (
            f"No symbols had >= {min_observations} finite non-flat observations in sub-window; "
            f"held fallback weights for {goal_id}."
        )
        return fallback, f"{flat_warning} {msg}" if flat_warning else msg

    sub_returns = window_returns[:, eligible_indices]
    sub_symbols = tuple(symbols[int(i)] for i in eligible_indices)

    return_estimator = build_return_estimator(DEFAULT_RETURN_ESTIMATOR, None)
    covariance_estimator = build_covariance_estimator(DEFAULT_COVARIANCE_ESTIMATOR, None)
    objective = build_objective(goal_id, None)
    constraint_objects = [
        c for c in build_constraints(constraint_specs) if c.capital_reserve_fraction() == 0.0
    ]
    solver = build_solver(DEFAULT_SOLVER, None)

    expected = return_estimator.estimate(sub_returns)
    covariance = covariance_estimator.estimate(sub_returns)

    context = OptimizeContext(
        expected_returns=expected,
        covariance=covariance,
        risk_free_rate=float(risk_free_rate),
        investable_capital=1.0,
        prices={},
        symbols=sub_symbols,
        exchanges=dict.fromkeys(sub_symbols, "HOSE"),
        sectors={s: (sectors or {}).get(s) or "Unknown" for s in sub_symbols},
    )

    try:
        report = solver.solve(
            objective=objective,
            constraints=constraint_objects,
            context=context,
        )
        if not report.success:
            raise ValueError(report.message)
        sub_weights = np.asarray(report.weights, dtype=np.float64)
        if not np.isfinite(sub_weights).all() or float(sub_weights.sum()) <= 0.0:
            raise ValueError("Solver returned non-finite or zero-sum weights.")
        sub_weights = np.clip(sub_weights, 0.0, None)
        sub_weights /= float(sub_weights.sum())

        # Verify constraints within tolerance
        for constraint in constraint_objects:
            vals = np.atleast_1d(constraint.fun(sub_weights, context))
            if vals.size > 0 and float(np.min(vals)) < -1e-3:
                raise ValueError("Solver solution violated constraints.")

        full_weights = np.zeros(n_assets, dtype=np.float64)
        full_weights[eligible_indices] = sub_weights
        return full_weights, flat_warning
    except Exception as exc:
        if previous_weights is not None and previous_weights.size == n_assets:
            msg = (
                f"Sub-window solve failed for {goal_id} ({exc}); "
                "carried previous weights forward."
            )
            return previous_weights.copy(), f"{flat_warning} {msg}" if flat_warning else msg
        msg = (
            f"Sub-window solve failed for {goal_id} ({exc}); "
            "used equal weight across eligible tickers."
        )
        return feasible_equal_weight(eligible), f"{flat_warning} {msg}" if flat_warning else msg


def compute_metrics(
    *,
    returns_series: Vector,
    total_one_way_turnover: float,
    total_cost_drag: float,
    risk_free_rate: float,
    trading_days: int = DEFAULT_TRADING_DAYS,
    in_sample_sharpe: float | None = None,
    in_sample_cagr: float | None = None,
) -> BacktestMetrics:
    """Compute CAGR, annualized volatility, Sharpe, max drawdown, turnover, and cost drag."""
    n_days = returns_series.size
    if n_days == 0:
        return BacktestMetrics(
            cagr=0.0,
            annualized_volatility=0.0,
            sharpe=0.0,
            max_drawdown=0.0,
            annual_turnover=0.0,
            total_cost_drag=total_cost_drag,
            in_sample_sharpe=in_sample_sharpe,
            in_sample_cagr=in_sample_cagr,
        )

    final_equity = float(np.prod(1.0 + returns_series))
    if final_equity > 0.0:
        cagr = float(final_equity ** (float(trading_days) / float(n_days)) - 1.0)
    else:
        cagr = -1.0

    vol = annualized_volatility(returns_series, trading_days)
    ann_mean = mean_return(returns_series, trading_days)
    sharpe = (ann_mean - float(risk_free_rate)) / vol if vol > 0.0 else 0.0
    _, max_dd = drawdown_series(returns_series)
    ann_turnover = float(total_one_way_turnover * (float(trading_days) / float(n_days)))

    return BacktestMetrics(
        cagr=cagr,
        annualized_volatility=vol,
        sharpe=sharpe,
        max_drawdown=max_dd,
        annual_turnover=ann_turnover,
        total_cost_drag=total_cost_drag,
        in_sample_sharpe=in_sample_sharpe,
        in_sample_cagr=in_sample_cagr,
    )


def simulate_oos_portfolio(
    *,
    series_id: str,
    label: str,
    oos_dates: Sequence[date],
    oos_returns: Matrix,
    rebalances: Sequence[RebalanceEvent],
    user_settings: UserSettings,
    symbols: Sequence[str] | None = None,
    market_rules: MarketRules = DEFAULT_MARKET_RULES,
    trading_days: int = DEFAULT_TRADING_DAYS,
    in_sample_sharpe: float | None = None,
    in_sample_cagr: float | None = None,
) -> BacktestSeries:
    """Simulate continuous weight-level daily drift with VN brokerage fee & sell tax."""
    n_days, n_assets = oos_returns.shape
    rebalance_map: dict[int, Vector] = {ev.day_index: ev.weights for ev in rebalances}

    broker_fee = float(user_settings.brokerage_fee_rate)
    sell_tax = float(market_rules.sell_tax)
    rf = float(user_settings.risk_free_rate)

    gross_daily = np.zeros(n_days, dtype=np.float64)
    net_daily = np.zeros(n_days, dtype=np.float64)

    weights = np.zeros(n_assets, dtype=np.float64)
    total_one_way_turnover = 0.0

    for t in range(n_days):
        cost_t = 0.0
        if t in rebalance_map:
            target = rebalance_map[t]
            buy_turnover = float(np.sum(np.maximum(0.0, target - weights)))
            sell_turnover = float(np.sum(np.maximum(0.0, weights - target)))
            cost_t = buy_turnover * broker_fee + sell_turnover * (broker_fee + sell_tax)
            # Exclude initial cash->invested entry from ongoing turnover?
            # Include all rebalances consistently via one-way turnover = 0.5*(buy+sell)
            total_one_way_turnover += 0.5 * (buy_turnover + sell_turnover)
            weights = target.copy()

        r_row = np.where(np.isfinite(oos_returns[t]), oos_returns[t], 0.0)
        r_p = float(weights @ r_row)
        gross_daily[t] = r_p
        net_daily[t] = (1.0 - cost_t) * (1.0 + r_p) - 1.0

        denom = 1.0 + r_p
        if denom > 1e-12:
            weights = weights * (1.0 + r_row) / denom
            w_sum = float(np.sum(weights))
            if w_sum > 0.0:
                weights /= w_sum

    gross_growth = 100.0 * np.cumprod(1.0 + gross_daily)
    net_growth = 100.0 * np.cumprod(1.0 + net_daily)
    gross_dd, _ = drawdown_series(gross_daily)
    net_dd, _ = drawdown_series(net_daily)

    gross_final = float(gross_growth[-1]) if gross_growth.size > 0 else 100.0
    net_final = float(net_growth[-1]) if net_growth.size > 0 else 100.0
    cost_drag = max(0.0, 1.0 - (net_final / gross_final)) if gross_final > 0.0 else 0.0

    gross_metrics = compute_metrics(
        returns_series=gross_daily,
        total_one_way_turnover=total_one_way_turnover,
        total_cost_drag=0.0,
        risk_free_rate=rf,
        trading_days=trading_days,
        in_sample_sharpe=in_sample_sharpe,
        in_sample_cagr=in_sample_cagr,
    )
    net_metrics = compute_metrics(
        returns_series=net_daily,
        total_one_way_turnover=total_one_way_turnover,
        total_cost_drag=cost_drag,
        risk_free_rate=rf,
        trading_days=trading_days,
        in_sample_sharpe=in_sample_sharpe,
        in_sample_cagr=in_sample_cagr,
    )

    snapshots: tuple[WeightSnapshot, ...] = ()
    avg_weights: dict[str, float] = {}
    if symbols is not None:
        snapshots = tuple(
            WeightSnapshot(
                date=oos_dates[ev.day_index],
                weights=weights_dict(symbols, ev.weights),
            )
            for ev in sorted(rebalances, key=lambda item: item.day_index)
            if 0 <= ev.day_index < len(oos_dates)
        )
        avg_weights = compute_average_weights(symbols, snapshots)

    return BacktestSeries(
        id=series_id,
        label=label,
        dates=tuple(oos_dates),
        gross_growth=tuple(float(x) for x in gross_growth),
        net_growth=tuple(float(x) for x in net_growth),
        gross_drawdown=tuple(float(x) for x in gross_dd),
        net_drawdown=tuple(float(x) for x in net_dd),
        gross_metrics=gross_metrics,
        net_metrics=net_metrics,
        weight_snapshots=snapshots,
        average_weights=avg_weights,
    )


def simulate_benchmark_series(
    *,
    benchmark_returns: Vector,
    benchmark_label: str,
    oos_dates: Sequence[date],
    risk_free_rate: float,
    trading_days: int = DEFAULT_TRADING_DAYS,
) -> BacktestSeries:
    """Build a BacktestSeries for the aligned market benchmark over OOS dates."""
    clean = np.where(np.isfinite(benchmark_returns), benchmark_returns, 0.0)
    growth = 100.0 * np.cumprod(1.0 + clean)
    dd, _ = drawdown_series(clean)
    metrics = compute_metrics(
        returns_series=clean,
        total_one_way_turnover=0.0,
        total_cost_drag=0.0,
        risk_free_rate=risk_free_rate,
        trading_days=trading_days,
    )
    return BacktestSeries(
        id="benchmark",
        label=benchmark_label,
        dates=tuple(oos_dates),
        gross_growth=tuple(float(x) for x in growth),
        net_growth=tuple(float(x) for x in growth),
        gross_drawdown=tuple(float(x) for x in dd),
        net_drawdown=tuple(float(x) for x in dd),
        gross_metrics=metrics,
        net_metrics=metrics,
    )


def in_sample_stats(
    *,
    train_returns: Matrix,
    weights: Vector,
    risk_free_rate: float,
    trading_days: int = DEFAULT_TRADING_DAYS,
) -> tuple[float, float]:
    """Return ``(in_sample_sharpe, in_sample_cagr)`` for fixed ``weights`` on ``train_returns``."""
    r_clean = np.where(np.isfinite(train_returns), train_returns, 0.0)
    port_ret = r_clean @ weights
    metrics = compute_metrics(
        returns_series=port_ret,
        total_one_way_turnover=0.0,
        total_cost_drag=0.0,
        risk_free_rate=risk_free_rate,
        trading_days=trading_days,
    )
    return metrics.sharpe, metrics.cagr
