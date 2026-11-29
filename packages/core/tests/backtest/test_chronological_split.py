"""Unit tests for chronological split backtesting."""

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


def test_chronological_split_zero_lookahead_bias() -> None:
    """Altering test-slice returns must never change train-fitted weights or in-sample stats."""
    rng = np.random.default_rng(123)
    n_days = 150
    symbols = ["VNM", "FPT", "ACB", "HPG", "MWG"]
    returns_a = rng.normal(0.0004, 0.012, size=(n_days, len(symbols)))
    returns_b = returns_a.copy()
    # Wildly perturb the last 30% (test slice)
    split_idx = round(n_days * 0.70)
    returns_b[split_idx:] = -0.05

    method = backtest_methods.get("chronological_split")()
    settings = UserSettings(brokerage_fee_rate=Decimal("0.0015"), risk_free_rate=0.03)
    constraints = [ConstraintSpec(id="max_weight", params={"max_weight": 0.40})]
    dates = _make_dates(n_days)

    res_a = method.run(
        dates=dates,
        symbols=symbols,
        returns=returns_a,
        constraint_specs=constraints,
        user_settings=settings,
        params={"train_ratio": 0.70},
    )
    res_b = method.run(
        dates=dates,
        symbols=symbols,
        returns=returns_b,
        constraint_specs=constraints,
        user_settings=settings,
        params={"train_ratio": 0.70},
    )

    assert len(res_a.strategies) == 3
    assert len(res_a.baselines) == 1  # Buy & Hold 1/N (no benchmark passed)
    for strat_a, strat_b in zip(res_a.strategies, res_b.strategies, strict=True):
        assert strat_a.net_metrics.in_sample_sharpe == pytest.approx(
            strat_b.net_metrics.in_sample_sharpe
        )
        assert strat_a.net_metrics.in_sample_cagr == pytest.approx(
            strat_b.net_metrics.in_sample_cagr
        )
        assert strat_a.net_growth[-1] > strat_b.net_growth[-1]
        assert len(strat_a.weight_snapshots) == 1
        assert strat_a.weight_snapshots[0].date == res_a.oos_start
        assert sum(strat_a.weight_snapshots[0].weights.values()) == pytest.approx(1.0)
        assert dict(strat_a.average_weights) == dict(strat_a.weight_snapshots[0].weights)


def test_chronological_split_rejects_short_window() -> None:
    """Windows below 60 train / 20 test days raise BacktestError."""
    rng = np.random.default_rng(1)
    returns = rng.normal(0.0, 0.01, size=(70, 3))
    method = backtest_methods.get("chronological_split")()
    with pytest.raises(BacktestError):
        method.run(
            dates=_make_dates(70),
            symbols=["AAA", "BBB", "CCC"],
            returns=returns,
            constraint_specs=[],
            user_settings=UserSettings(),
            params={"train_ratio": 0.70},
        )
