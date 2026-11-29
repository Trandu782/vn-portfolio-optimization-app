"""Out-of-sample backtesting and resampling domain logic (pure Python / NumPy / SciPy).

Importing this package registers all built-in :class:`BacktestMethod`
implementations in :data:`backtest_methods`.
"""

from __future__ import annotations

from core.backtest import block_bootstrap as _block_bootstrap  # noqa: F401
from core.backtest import chronological_split as _chronological_split  # noqa: F401
from core.backtest import walk_forward as _walk_forward  # noqa: F401
from core.backtest.block_bootstrap import BlockBootstrapParams, run_block_bootstrap
from core.backtest.chronological_split import ChronologicalSplitParams
from core.backtest.interfaces import (
    DEFAULT_TIME_BUDGET_SECONDS,
    DEFAULT_TRADING_DAYS,
    MIN_ELIGIBLE_OBSERVATIONS,
    BacktestError,
    BacktestMethod,
    BacktestMetrics,
    BacktestResult,
    BacktestSeries,
    BootstrapBandSeries,
    BootstrapResult,
    BootstrapStatSummary,
    backtest_methods,
)
from core.backtest.walk_forward import WalkForwardParams

__all__ = [
    "DEFAULT_TIME_BUDGET_SECONDS",
    "DEFAULT_TRADING_DAYS",
    "MIN_ELIGIBLE_OBSERVATIONS",
    "BacktestError",
    "BacktestMethod",
    "BacktestMetrics",
    "BacktestResult",
    "BacktestSeries",
    "BlockBootstrapParams",
    "BootstrapBandSeries",
    "BootstrapResult",
    "BootstrapStatSummary",
    "ChronologicalSplitParams",
    "WalkForwardParams",
    "backtest_methods",
    "run_block_bootstrap",
]
