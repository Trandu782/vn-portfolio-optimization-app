"""Unit tests for core.risk.compare_stocks."""

from __future__ import annotations

from datetime import date

import numpy as np
import pytest

from core.risk._math import beta as math_beta
from core.risk.compare_stocks import compute_stock_comparisons


def test_compute_stock_comparisons_returns_metrics_and_equal_weight() -> None:
    dates = [
        date(2025, 1, 2),
        date(2025, 1, 3),
        date(2025, 1, 6),
        date(2025, 1, 7),
        date(2025, 1, 8),
    ]
    returns = np.array(
        [
            [0.01, -0.02],
            [0.02, 0.01],
            [-0.01, 0.03],
            [0.03, 0.00],
            [0.01, 0.02],
        ],
        dtype=np.float64,
    )
    benchmark = np.array([0.005, 0.01, -0.005, 0.015, 0.005], dtype=np.float64)

    report = compute_stock_comparisons(
        symbols=["VNM", "FPT"],
        dates=dates,
        returns=returns,
        benchmark_returns=benchmark,
        risk_free_rate=0.04,
        trading_days=252,
    )

    assert report.dates == tuple(dates)
    assert len(report.stocks) == 2
    vnm, fpt = report.stocks
    assert vnm.symbol == "VNM"
    assert fpt.symbol == "FPT"

    expected_vnm_total = float(np.prod(1.0 + returns[:, 0]) - 1.0)
    expected_bench_total = float(np.prod(1.0 + benchmark) - 1.0)
    assert vnm.performance.total_return == pytest.approx(expected_vnm_total)
    assert report.benchmark_performance.total_return == pytest.approx(expected_bench_total)
    assert vnm.excess_return == pytest.approx(
        vnm.performance.total_return - report.benchmark_performance.total_return
    )
    assert vnm.beta == pytest.approx(math_beta(returns[:, 0], benchmark))
    assert vnm.volatility > 0.0
    assert vnm.sharpe is not None

    eq_series = 0.5 * returns[:, 0] + 0.5 * returns[:, 1]
    expected_eq_total = float(np.prod(1.0 + eq_series) - 1.0)
    assert report.equal_weight_performance.total_return == pytest.approx(expected_eq_total)


def test_compute_stock_comparisons_handles_nans_flat_returns_and_zero_variance_benchmark() -> None:
    dates = [
        date(2025, 1, 2),
        date(2025, 1, 3),
        date(2025, 1, 6),
        date(2025, 1, 7),
    ]
    # Stock A: flat 0.0 returns -> vol == 0 -> sharpe is None
    # Stock B: only 1 finite observation -> vol == 0 -> sharpe is None, beta is None
    returns = np.array(
        [
            [0.0, np.nan],
            [0.0, np.nan],
            [0.0, np.nan],
            [0.0, 0.02],
        ],
        dtype=np.float64,
    )
    zero_var_benchmark = np.array([0.01, 0.01, 0.01, 0.01], dtype=np.float64)

    report = compute_stock_comparisons(
        symbols=["FLAT", "SPARSE"],
        dates=dates,
        returns=returns,
        benchmark_returns=zero_var_benchmark,
        risk_free_rate=0.04,
        trading_days=252,
    )

    flat, sparse = report.stocks
    assert flat.volatility == 0.0
    assert flat.sharpe is None
    assert flat.beta is None
    assert sparse.volatility == 0.0
    assert sparse.sharpe is None
    assert sparse.beta is None


def test_compute_stock_comparisons_validates_inputs() -> None:
    dates = [date(2025, 1, 2), date(2025, 1, 3)]
    returns = np.array([[0.01, 0.02], [0.01, 0.02]], dtype=np.float64)
    benchmark = np.array([0.01, 0.01], dtype=np.float64)

    with pytest.raises(ValueError, match="at least one symbol"):
        compute_stock_comparisons(
            symbols=[],
            dates=dates,
            returns=np.empty((2, 0), dtype=np.float64),
            benchmark_returns=benchmark,
            risk_free_rate=0.04,
        )

    with pytest.raises(ValueError, match="column per symbol"):
        compute_stock_comparisons(
            symbols=["VNM"],
            dates=dates,
            returns=returns,
            benchmark_returns=benchmark,
            risk_free_rate=0.04,
        )

    with pytest.raises(ValueError, match="one entry per returns row"):
        compute_stock_comparisons(
            symbols=["VNM", "FPT"],
            dates=[date(2025, 1, 2)],
            returns=returns,
            benchmark_returns=benchmark,
            risk_free_rate=0.04,
        )

    with pytest.raises(ValueError, match="benchmark returns"):
        compute_stock_comparisons(
            symbols=["VNM", "FPT"],
            dates=dates,
            returns=returns,
            benchmark_returns=np.array([0.01], dtype=np.float64),
            risk_free_rate=0.04,
        )
