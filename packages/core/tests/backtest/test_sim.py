"""Unit tests for core.backtest._sim."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

import numpy as np

from core.backtest._sim import (
    RebalanceEvent,
    simulate_oos_portfolio,
    solve_strategy_weights,
    weights_dict,
)
from core.optimize.interfaces import ConstraintSpec
from core.settings import UserSettings


def _dates(n: int) -> list[date]:
    start = date(2024, 1, 1)
    return [start + timedelta(days=i) for i in range(n)]


def test_simulate_oos_daily_drift_and_vn_costs() -> None:
    """Gross vs Net should reflect initial buy fee and rebalance buy+sell fee+tax."""
    dates = _dates(4)
    # 2 assets: A grows 10% day 1, flat after; B flat
    returns = np.array(
        [
            [0.10, 0.00],
            [0.00, 0.00],
            [0.00, 0.00],
            [0.00, 0.00],
        ],
        dtype=np.float64,
    )
    target = np.array([0.5, 0.5], dtype=np.float64)
    # Rebalance at day 0 (initial buy) and day 2 (rebalance back to 50/50)
    rebalances = [
        RebalanceEvent(day_index=0, weights=target),
        RebalanceEvent(day_index=2, weights=target),
    ]
    settings = UserSettings(brokerage_fee_rate=Decimal("0.0015"), risk_free_rate=0.03)
    series = simulate_oos_portfolio(
        series_id="test",
        label="Test",
        oos_dates=dates,
        oos_returns=returns,
        rebalances=rebalances,
        user_settings=settings,
    )

    assert len(series.gross_growth) == 4
    assert len(series.net_growth) == 4
    # Day 0: gross = 100 * 1.05 = 105.0
    assert np.isclose(series.gross_growth[0], 105.0)
    # Day 0 net: initial buy turnover = 1.0 * 0.0015 = 0.0015
    assert np.isclose(series.net_growth[0], 105.0 * (1.0 - 0.0015))
    # Net final < Gross final due to entry fee + day 2 rebalance sell tax & fee
    assert series.net_growth[-1] < series.gross_growth[-1]
    assert series.net_metrics.total_cost_drag > 0.0
    assert series.net_metrics.annual_turnover > 0.0


def test_solve_strategy_weights_infeasible_fallback() -> None:
    """When max_weight is infeasible for eligible count, fallback emits a warning."""
    rng = np.random.default_rng(42)
    # 3 symbols, but max_weight=0.20 (needs >= 5 symbols to sum to 1)
    returns = rng.normal(0.0005, 0.01, size=(100, 3))
    weights, warn = solve_strategy_weights(
        goal_id="min_variance",
        window_returns=returns,
        symbols=["AAA", "BBB", "CCC"],
        constraint_specs=[ConstraintSpec(id="max_weight", params={"max_weight": 0.20})],
        risk_free_rate=0.03,
    )
    assert warn is not None
    assert np.isclose(weights.sum(), 1.0)
    assert np.allclose(weights, np.array([1 / 3, 1 / 3, 1 / 3]))


def test_weights_dict_zeros_dust_and_renormalizes() -> None:
    cleaned = weights_dict(
        ["VNM", "FPT", "ACB"],
        np.array([0.60, 1e-8, 0.40 - 1e-8], dtype=np.float64),
    )
    assert cleaned["FPT"] == 0.0
    assert np.isclose(sum(cleaned.values()), 1.0)
    assert np.isclose(cleaned["VNM"], 0.60)
    assert np.isclose(cleaned["ACB"], 0.40)


def test_solve_strategy_weights_excludes_flat_zero_variance_ticker() -> None:
    """Flat 0.0-return tickers are excluded with 0.0 weight and a clear warning."""
    rng = np.random.default_rng(11)
    n_days = 100
    returns = np.column_stack(
        [
            rng.normal(0.0005, 0.015, size=n_days),
            rng.normal(0.0004, 0.012, size=n_days),
            np.zeros(n_days, dtype=np.float64),  # flat/suspended ticker
        ]
    )
    weights, warn = solve_strategy_weights(
        goal_id="min_variance",
        window_returns=returns,
        symbols=["VNM", "FPT", "FLAT"],
        constraint_specs=[ConstraintSpec(id="max_weight", params={"max_weight": 0.60})],
        risk_free_rate=0.03,
    )
    assert warn is not None
    assert "FLAT" in warn
    assert weights[2] == 0.0
    assert np.isclose(weights.sum(), 1.0)
