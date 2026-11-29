"""Stationary block bootstrap resampling (Politis & Romano) for portfolio stress-testing."""

from __future__ import annotations

import time
from collections.abc import Mapping, Sequence
from datetime import date
from typing import Any

import numpy as np
from pydantic import BaseModel, Field

from core.backtest._sim import SURVIVORSHIP_BIAS_WARNING, validate_backtest_inputs, weights_dict
from core.backtest.interfaces import (
    DEFAULT_TIME_BUDGET_SECONDS,
    DEFAULT_TRADING_DAYS,
    BacktestError,
    BacktestResult,
    BootstrapBandSeries,
    BootstrapResult,
    BootstrapStatSummary,
    Matrix,
    Vector,
    backtest_methods,
)
from core.market_rules import DEFAULT_MARKET_RULES, MarketRules
from core.optimize.interfaces import ConstraintSpec
from core.settings import UserSettings

MIN_BOOTSTRAP_OBSERVATIONS = 30


class BlockBootstrapParams(BaseModel):
    """Parameters for stationary block bootstrap resampling."""

    num_paths: int = Field(
        default=1000,
        ge=100,
        le=5000,
        description="Number of synthetic multi-asset market paths to simulate.",
    )
    expected_block_length: int = Field(
        default=20,
        ge=2,
        le=126,
        description="Mean block length b in trading days (geometric transition p = 1/b).",
    )
    horizon_days: int | None = Field(
        default=252,
        ge=20,
        le=1260,
        description="Simulated path length in trading days (null matches full window).",
    )
    seed: int | None = Field(
        default=None,
        description="Optional random seed for reproducible paths.",
    )


def _summarize_paths(
    path_returns: Matrix,
    *,
    risk_free_rate: float,
    trading_days: int,
) -> tuple[Matrix, Vector, Vector, Vector, Vector]:
    """Compute growth, CAGR, vol, Sharpe, and max drawdown across all simulated paths."""
    horizon = path_returns.shape[1]
    equity = np.cumprod(1.0 + path_returns, axis=1)
    growth = 100.0 * equity

    final_eq = equity[:, -1]
    cagr = np.where(
        final_eq > 0.0,
        np.power(np.maximum(final_eq, 1e-12), float(trading_days) / float(horizon)) - 1.0,
        -1.0,
    )
    vol = np.std(path_returns, axis=1, ddof=1) * np.sqrt(float(trading_days))
    ann_mean = np.mean(path_returns, axis=1) * float(trading_days)
    sharpe = np.where(vol > 0.0, (ann_mean - float(risk_free_rate)) / vol, 0.0)

    peak = np.maximum.accumulate(equity, axis=1)
    drawdowns = equity / peak - 1.0
    max_dd = -np.min(drawdowns, axis=1)
    return growth, cagr, vol, sharpe, max_dd


def _stat_summary(values: Vector) -> BootstrapStatSummary:
    """Return p5, p50, and p95 for a 1D array of per-path statistics."""
    p5, p50, p95 = np.percentile(values, [5, 50, 95])
    return BootstrapStatSummary(p5=float(p5), p50=float(p50), p95=float(p95))


def run_block_bootstrap(
    *,
    dates: Sequence[date],
    symbols: Sequence[str],
    returns: Matrix,
    target_weights: Mapping[str, float],
    risk_free_rate: float,
    params: dict[str, Any] | None = None,
    trading_days: int = DEFAULT_TRADING_DAYS,
    time_budget_seconds: float = DEFAULT_TIME_BUDGET_SECONDS,
) -> BootstrapResult:
    """Run paired stationary block bootstrap for ``target_weights`` vs Equal Weight ``1/N``."""
    started = time.monotonic()
    clean_dates, clean_symbols = validate_backtest_inputs(dates, symbols, returns)
    parsed = BlockBootstrapParams.model_validate(params or {})

    n_days, n_assets = returns.shape
    if n_days < MIN_BOOTSTRAP_OBSERVATIONS:
        raise BacktestError(
            f"Block bootstrap requires at least {MIN_BOOTSTRAP_OBSERVATIONS} observations; "
            f"got {n_days}."
        )

    horizon = parsed.horizon_days if parsed.horizon_days is not None else len(clean_dates)

    # Align target weights to symbols
    w_star = np.array(
        [max(0.0, float(target_weights.get(sym, 0.0))) for sym in clean_symbols],
        dtype=np.float64,
    )
    w_sum = float(np.sum(w_star))
    if w_sum <= 0.0:
        raise BacktestError("target_weights must have a positive sum for block bootstrap.")
    w_star /= w_sum

    warnings: list[str] = [SURVIVORSHIP_BIAS_WARNING]
    for j, sym in enumerate(clean_symbols):
        if w_star[j] <= 0.0:
            continue
        finite_count = int(np.sum(np.isfinite(returns[:, j])))
        if finite_count < MIN_BOOTSTRAP_OBSERVATIONS:
            raise BacktestError(
                f"Insufficient return history for {sym} in selected window "
                f"({finite_count} valid days; need at least {MIN_BOOTSTRAP_OBSERVATIONS})."
            )
        if finite_count < n_days:
            missing_days = n_days - finite_count
            warnings.append(
                f"{sym} has {missing_days} missing trading days in this window "
                "(treated as 0% return on missing days)."
            )

    w_eq = np.full(n_assets, 1.0 / float(n_assets), dtype=np.float64)

    # Clean returns for linear combination (missing days treated as 0.0 return)
    clean_returns = np.where(np.isfinite(returns), returns, 0.0)
    r_star = clean_returns @ w_star
    r_eq = clean_returns @ w_eq

    rng = np.random.default_rng(parsed.seed)
    p_new_block = 1.0 / float(parsed.expected_block_length)
    num_paths = parsed.num_paths

    # Generate stationary block indices with circular wrap-around
    indices = np.empty((num_paths, horizon), dtype=np.int64)
    indices[:, 0] = rng.integers(0, n_days, size=num_paths)

    jump_mask = rng.random((num_paths, horizon - 1)) < p_new_block
    random_starts = rng.integers(0, n_days, size=(num_paths, horizon - 1))

    for t in range(1, horizon):
        if t % 64 == 0 and (time.monotonic() - started > time_budget_seconds):
            raise BacktestError(
                f"Block bootstrap exceeded the {time_budget_seconds:.1f}s compute budget."
            )
        prev_next = (indices[:, t - 1] + 1) % n_days
        indices[:, t] = np.where(jump_mask[:, t - 1], random_starts[:, t - 1], prev_next)

    if time.monotonic() - started > time_budget_seconds:
        raise BacktestError(
            f"Block bootstrap exceeded the {time_budget_seconds:.1f}s compute budget."
        )

    paths_star = r_star[indices]
    paths_eq = r_eq[indices]

    growth_star, cagr_star, vol_star, sharpe_star, max_dd_star = _summarize_paths(
        paths_star, risk_free_rate=risk_free_rate, trading_days=trading_days
    )
    growth_eq, _, _, sharpe_eq, _ = _summarize_paths(
        paths_eq, risk_free_rate=risk_free_rate, trading_days=trading_days
    )

    p5, p25, p50, p75, p95 = np.percentile(growth_star, [5, 25, 50, 75, 95], axis=0)
    eq_p50 = np.percentile(growth_eq, 50, axis=0)
    win_rate = float(np.mean(sharpe_star > sharpe_eq))

    return BootstrapResult(
        method_id="block_bootstrap",
        method_name="Stress-Test Resampling (Stationary Block Bootstrap)",
        num_paths=num_paths,
        expected_block_length=parsed.expected_block_length,
        horizon_days=horizon,
        seed=parsed.seed,
        growth_bands=BootstrapBandSeries(
            days=tuple(range(1, horizon + 1)),
            p5=tuple(float(x) for x in p5),
            p25=tuple(float(x) for x in p25),
            p50=tuple(float(x) for x in p50),
            p75=tuple(float(x) for x in p75),
            p95=tuple(float(x) for x in p95),
            equal_weight_p50=tuple(float(x) for x in eq_p50),
        ),
        sharpe=_stat_summary(sharpe_star),
        cagr=_stat_summary(cagr_star),
        volatility=_stat_summary(vol_star),
        max_drawdown=_stat_summary(max_dd_star),
        win_rate_vs_equal_weight=win_rate,
        warnings=tuple(warnings),
        symbols=clean_symbols,
        target_weights=weights_dict(clean_symbols, w_star),
        equal_weights=weights_dict(clean_symbols, w_eq),
    )


@backtest_methods.register(
    id="block_bootstrap",
    name="Stress-Test Resampling (Stationary Block Bootstrap)",
    description=(
        "Samples multi-week historical blocks with random geometric lengths to generate "
        "synthetic market paths while preserving crash streaks and cross-stock correlations."
    ),
    parameter_schema=BlockBootstrapParams,
)
class BlockBootstrapMethod:
    """Registry adapter for stationary block bootstrap."""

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
        del (
            dates,
            symbols,
            returns,
            constraint_specs,
            user_settings,
            sectors,
            benchmark_returns,
            benchmark_label,
            params,
            market_rules,
            trading_days,
            time_budget_seconds,
        )
        raise BacktestError(
            "block_bootstrap requires target_weights; call run_block_bootstrap()."
        )
