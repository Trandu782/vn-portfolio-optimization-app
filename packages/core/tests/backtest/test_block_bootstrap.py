"""Unit tests for stationary block bootstrap resampling."""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pytest

from core.backtest import BacktestError, run_block_bootstrap


def _make_dates(n: int) -> list[date]:
    start = date(2023, 1, 2)
    return [start + timedelta(days=i) for i in range(n)]


def test_block_bootstrap_determinism_and_monotonic_percentiles() -> None:
    """Fixed seed produces identical results and monotonic percentile bands."""
    rng = np.random.default_rng(99)
    n_days = 180
    symbols = ["VNM", "FPT", "ACB"]
    returns = rng.normal(0.0005, 0.012, size=(n_days, len(symbols)))
    dates = _make_dates(n_days)
    weights = {"VNM": 0.5, "FPT": 0.3, "ACB": 0.2}

    res_1 = run_block_bootstrap(
        dates=dates,
        symbols=symbols,
        returns=returns,
        target_weights=weights,
        risk_free_rate=0.03,
        params={"num_paths": 200, "expected_block_length": 20, "horizon_days": 60, "seed": 42},
    )
    res_2 = run_block_bootstrap(
        dates=dates,
        symbols=symbols,
        returns=returns,
        target_weights=weights,
        risk_free_rate=0.03,
        params={"num_paths": 200, "expected_block_length": 20, "horizon_days": 60, "seed": 42},
    )

    assert res_1.growth_bands.p50 == res_2.growth_bands.p50
    assert res_1.sharpe == res_2.sharpe
    assert res_1.win_rate_vs_equal_weight == res_2.win_rate_vs_equal_weight
    assert 0.0 <= res_1.win_rate_vs_equal_weight <= 1.0

    for i in range(60):
        assert (
            res_1.growth_bands.p5[i]
            <= res_1.growth_bands.p25[i]
            <= res_1.growth_bands.p50[i]
            <= res_1.growth_bands.p75[i]
            <= res_1.growth_bands.p95[i]
        )

    assert res_1.sharpe.p5 <= res_1.sharpe.p50 <= res_1.sharpe.p95
    assert list(res_1.symbols) == symbols
    assert sum(res_1.target_weights.values()) == pytest.approx(1.0)
    assert sum(res_1.equal_weights.values()) == pytest.approx(1.0)
    assert res_1.target_weights["VNM"] == pytest.approx(0.5)
    assert res_1.equal_weights["VNM"] == pytest.approx(1.0 / 3.0)


def test_block_bootstrap_horizon_none_uses_full_window() -> None:
    """Setting horizon_days=None matches the full input length."""
    rng = np.random.default_rng(5)
    n_days = 100
    symbols = ["VNM", "FPT"]
    returns = rng.normal(0.0003, 0.01, size=(n_days, 2))
    res = run_block_bootstrap(
        dates=_make_dates(n_days),
        symbols=symbols,
        returns=returns,
        target_weights={"VNM": 0.6, "FPT": 0.4},
        risk_free_rate=0.03,
        params={"num_paths": 100, "expected_block_length": 10, "horizon_days": None, "seed": 1},
    )
    assert res.horizon_days == n_days
    assert len(res.growth_bands.days) == n_days


def test_block_bootstrap_rejects_short_window() -> None:
    """Fewer than 30 observations raises BacktestError."""
    rng = np.random.default_rng(3)
    returns = rng.normal(0.0, 0.01, size=(20, 2))
    with pytest.raises(BacktestError):
        run_block_bootstrap(
            dates=_make_dates(20),
            symbols=["VNM", "FPT"],
            returns=returns,
            target_weights={"VNM": 0.5, "FPT": 0.5},
            risk_free_rate=0.03,
        )


def test_block_bootstrap_rejects_weighted_symbol_with_insufficient_history() -> None:
    """A weighted symbol with < 30 finite observations raises BacktestError."""
    rng = np.random.default_rng(11)
    n_days = 80
    returns = rng.normal(0.0002, 0.01, size=(n_days, 2))
    returns[:60, 1] = np.nan  # only 20 valid days for FPT
    with pytest.raises(BacktestError, match="FPT"):
        run_block_bootstrap(
            dates=_make_dates(n_days),
            symbols=["VNM", "FPT"],
            returns=returns,
            target_weights={"VNM": 0.7, "FPT": 0.3},
            risk_free_rate=0.03,
        )


def test_block_bootstrap_warns_on_partial_missing_days() -> None:
    """Partial missing days (>= 30 finite, < n_days) emits a warning and still runs."""
    rng = np.random.default_rng(12)
    n_days = 80
    returns = rng.normal(0.0002, 0.01, size=(n_days, 2))
    returns[:15, 1] = np.nan  # 65 valid days for FPT
    res = run_block_bootstrap(
        dates=_make_dates(n_days),
        symbols=["VNM", "FPT"],
        returns=returns,
        target_weights={"VNM": 0.7, "FPT": 0.3},
        risk_free_rate=0.03,
        params={"num_paths": 100, "expected_block_length": 10, "horizon_days": 40, "seed": 7},
    )
    assert any("FPT" in w and "15 missing trading days" in w for w in res.warnings)
