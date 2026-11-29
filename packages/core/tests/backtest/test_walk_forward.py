"""Unit tests for walk-forward backtesting."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

import numpy as np
import pytest

from core.backtest import BacktestError, backtest_methods
from core.optimize.interfaces import ConstraintSpec
from core.settings import UserSettings


def _make_dates(n: int) -> list[date]:
    start = date(2023, 1, 2)
    return [start + timedelta(days=i) for i in range(n)]


def test_walk_forward_rolling_vs_expanding_and_eligibility() -> None:
    """Verify rolling vs expanding, cadence, benchmark inclusion, and <60d eligibility."""
    rng = np.random.default_rng(7)
    n_days = 200
    symbols = ["VNM", "FPT", "ACB", "HPG", "VCB"]
    returns = rng.normal(0.0005, 0.01, size=(n_days, len(symbols)))
    # Make VCB have NaN for the first 120 days so it's ineligible at early rebalances
    returns[:120, 4] = np.nan
    benchmark = rng.normal(0.0003, 0.009, size=n_days)

    method = backtest_methods.get("walk_forward")()
    settings = UserSettings(brokerage_fee_rate=Decimal("0.0015"), risk_free_rate=0.03)
    constraints = [ConstraintSpec(id="max_weight", params={"max_weight": 0.40})]
    dates = _make_dates(n_days)

    res_rolling = method.run(
        dates=dates,
        symbols=symbols,
        returns=returns,
        constraint_specs=constraints,
        user_settings=settings,
        benchmark_returns=benchmark,
        benchmark_label="VNINDEX",
        params={"window_type": "rolling", "lookback_days": 80, "rebalance_days": 30},
    )
    res_expanding = method.run(
        dates=dates,
        symbols=symbols,
        returns=returns,
        constraint_specs=constraints,
        user_settings=settings,
        benchmark_returns=benchmark,
        benchmark_label="VNINDEX",
        params={"window_type": "expanding", "lookback_days": 80, "rebalance_days": 30},
    )

    # OOS length = 200 - 80 = 120; rebalances at 80, 110, 140, 170 -> 4 dates
    assert len(res_rolling.dates) == 120
    assert len(res_rolling.rebalance_dates) == 4
    assert len(res_rolling.baselines) == 2  # Buy & Hold + VNINDEX
    assert res_rolling.baselines[1].label == "VNINDEX"
    assert len(res_expanding.dates) == 120
    assert any("Survivorship bias" in w for w in res_rolling.warnings)
    for strat in res_rolling.strategies:
        assert len(strat.weight_snapshots) == len(res_rolling.rebalance_dates)
        assert [s.date for s in strat.weight_snapshots] == list(res_rolling.rebalance_dates)
        for sym in symbols:
            mean_w = sum(s.weights[sym] for s in strat.weight_snapshots) / len(
                strat.weight_snapshots
            )
            assert strat.average_weights[sym] == pytest.approx(mean_w)


def test_walk_forward_excludes_flat_ticker_in_subwindow() -> None:
    """A ticker with 0.0 returns across a sub-window gets 0.0 weight and a warning."""
    rng = np.random.default_rng(17)
    n_days = 140
    symbols = ["AAA", "BBB", "FLAT"]
    returns = np.column_stack(
        [
            rng.normal(0.0005, 0.012, size=n_days),
            rng.normal(0.0004, 0.010, size=n_days),
            np.zeros(n_days, dtype=np.float64),
        ]
    )
    method = backtest_methods.get("walk_forward")()
    res = method.run(
        dates=_make_dates(n_days),
        symbols=symbols,
        returns=returns,
        constraint_specs=[ConstraintSpec(id="max_weight", params={"max_weight": 0.60})],
        user_settings=UserSettings(),
        params={"window_type": "rolling", "lookback_days": 80, "rebalance_days": 30},
    )
    assert any("FLAT" in w for w in res.warnings)
    min_var = next(s for s in res.strategies if s.id == "min_variance")
    assert all(snap.weights["FLAT"] == 0.0 for snap in min_var.weight_snapshots)


def test_walk_forward_rejects_short_window() -> None:
    """Require total_days >= lookback_days + 20."""
    rng = np.random.default_rng(2)
    returns = rng.normal(0.0, 0.01, size=(100, 3))
    method = backtest_methods.get("walk_forward")()
    with pytest.raises(BacktestError):
        method.run(
            dates=_make_dates(100),
            symbols=["AAA", "BBB", "CCC"],
            returns=returns,
            constraint_specs=[],
            user_settings=UserSettings(),
            params={"lookback_days": 90, "rebalance_days": 21},
        )
