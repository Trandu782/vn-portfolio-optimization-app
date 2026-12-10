"""Risk analytics: pluggable metrics in one registry.

Importing this package registers every built-in metric. ``sharpe_ratio`` stays
available for the existing Sharpe endpoint; the analytical metrics here operate on
an aligned returns matrix, the portfolio weights and a benchmark.
"""

from __future__ import annotations

from core.risk import metrics as _metrics  # noqa: F401  # registers the built-in metrics
from core.risk._math import aligned_benchmark_returns
from core.risk.compare_stocks import (
    StockComparisonItem,
    StockComparisonReport,
    compute_stock_comparisons,
)
from core.risk.engine import compute_benchmark_risk, compute_risk
from core.risk.interfaces import (
    DEFAULT_CONFIDENCE,
    DEFAULT_TRADING_DAYS,
    Matrix,
    Performance,
    RiskContext,
    RiskMetric,
    RiskReport,
    Vector,
    build_risk_metric,
    risk_metrics,
)
from core.risk.performance import compute_performance
from core.risk.price_range import (
    PRICE_RANGE_WINDOWS,
    PriceRangeBar,
    PriceRangeWindow,
    PriceRangeWindowKey,
    PriceStatus,
    TickerPriceRange,
    classify_1d_status,
    compute_ticker_price_range,
    compute_window_range,
    exchange_rule_for,
)
from core.risk.sharpe import sharpe_ratio

__all__ = [
    "DEFAULT_CONFIDENCE",
    "DEFAULT_TRADING_DAYS",
    "PRICE_RANGE_WINDOWS",
    "Matrix",
    "Performance",
    "PriceRangeBar",
    "PriceRangeWindow",
    "PriceRangeWindowKey",
    "PriceStatus",
    "RiskContext",
    "RiskMetric",
    "RiskReport",
    "StockComparisonItem",
    "StockComparisonReport",
    "TickerPriceRange",
    "Vector",
    "aligned_benchmark_returns",
    "build_risk_metric",
    "classify_1d_status",
    "compute_benchmark_risk",
    "compute_performance",
    "compute_risk",
    "compute_stock_comparisons",
    "compute_ticker_price_range",
    "compute_window_range",
    "exchange_rule_for",
    "risk_metrics",
    "sharpe_ratio",
]
