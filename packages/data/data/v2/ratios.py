"""Ratio-set configuration and pure statistics for V2b fundamentals.

The SSI ``finance-indicator`` feed publishes a superset of the spec's trimmed ratio
set (``docs/V2_SPEC.md`` section 6). This module is the single source of truth for:

* the four peer groups (general, banks, securities, insurance) and their ratio sets;
* the ICB level-2 sectors that belong to each group;
* direction-aware colouring metadata (higher-better / lower-better / neutral);
* the valuation multiples where a non-positive value is not meaningful ("n/m");
* pure winsorized-mean, percentile and percentile-rank helpers shared by the
  precompute sector statistics and the read-side fundamentals service.

Units: ratios keep the adapter normalization, so every percentage is a 0-100
number (ROE ``17.3`` means 17.3%) and P/E, P/B are dimensionless multiples.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from statistics import fmean
from typing import Literal

RatioGroup = Literal["general", "banks", "securities", "insurance"]
RatioUnit = Literal["percent", "multiple", "days", "vnd"]

#: Profitability, growth, solvency, liquidity, efficiency and valuation ratios (general).
GENERAL_RATIOS: tuple[str, ...] = (
    # Valuation
    "pe",
    "pb",
    "evToEbitda",
    "dividendYield",
    "eps",
    "bvps",
    # Profitability
    "grossProfitMargin",
    "operatingProfitMargin",
    "netProfitMargin",
    "roe",
    "roa",
    "roic",
    "postTaxOnPreTax",
    "preTaxOnEbit",
    # Growth
    "epsGrowth",
    "bvpsGrowth",
    "ebitdaPerShareGrowth",
    # Solvency
    "debtEquity",
    "debtAsset",
    "debtToEbitda",
    "payableToEquity",
    "shortOnLongDebt",
    "interestCoverage",
    "equityToAsset",
    "assetToEquity",
    # Liquidity
    "currentRatio",
    "quickRatio",
    "cashToEquity",
    "cashToMarketCap",
    # Efficiency
    "assetTurnover",
    "revenueToWorkingCapital",
    "daysReceivable",
    "daysInventory",
    "daysPayable",
    "cashConversionCycle",
    "capexToFixedAsset",
)

#: Bank set: bank-specific profitability, growth, efficiency, funding/liquidity and asset quality.
BANK_RATIOS: tuple[str, ...] = (
    # Valuation
    "pe",
    "pb",
    "dividendYield",
    "eps",
    "bvps",
    # Profitability
    "roe",
    "roa",
    "nim",
    "netProfitToToi",
    "preProvisionToToi",
    "nonInterestToToi",
    # Growth
    "loanGrowth",
    "epsGrowth",
    "bvpsGrowth",
    # Efficiency
    "cir",
    # Liquidity
    "ldr",
    "lar",
    "loanToEarningAsset",
    "depositToEarningAsset",
    "liquidityToLiability",
    # Asset quality
    "npl",
    "provisionCoverage",
    "badDebtToAsset",
    "writeoffRate",
)

#: Securities-company set: general ratios excluding inventory/interest-coverage items.
SECURITIES_RATIOS: tuple[str, ...] = tuple(
    r
    for r in GENERAL_RATIOS
    if r
    not in {
        "roic",
        "daysInventory",
        "cashConversionCycle",
        "interestCoverage",
        "shortOnLongDebt",
    }
)

#: Insurance-company set: valuation, profitability, growth, solvency, liquidity, and capex.
INSURANCE_RATIOS: tuple[str, ...] = (
    # Valuation
    "pe",
    "pb",
    "dividendYield",
    "eps",
    "bvps",
    # Profitability
    "roe",
    "roa",
    "postTaxOnPreTax",
    "preTaxOnEbit",
    # Growth
    "epsGrowth",
    "bvpsGrowth",
    "ebitdaPerShareGrowth",
    # Solvency
    "debtEquity",
    "debtAsset",
    "payableToEquity",
    "equityToAsset",
    "assetToEquity",
    # Liquidity
    "currentRatio",
    "quickRatio",
    "cashToEquity",
    "cashToMarketCap",
    # Efficiency
    "capexToFixedAsset",
)

#: The ratio set for each peer group.
RATIO_SETS: dict[RatioGroup, tuple[str, ...]] = {
    "general": GENERAL_RATIOS,
    "banks": BANK_RATIOS,
    "securities": SECURITIES_RATIOS,
    "insurance": INSURANCE_RATIOS,
}

#: ICB level-2 sectors that are banks (compared only with banks).
BANK_SECTORS: frozenset[str] = frozenset({"Banks"})
#: ICB level-2 sectors that are securities firms (compared only with securities).
SECURITIES_SECTORS: frozenset[str] = frozenset({"Financial Services"})
#: ICB level-2 sectors that use the insurance financial ratio set.
INSURANCE_SECTORS: frozenset[str] = frozenset({"Insurance"})

#: Ratios where a higher value is better.
HIGHER_IS_BETTER: frozenset[str] = frozenset(
    {
        "grossProfitMargin",
        "operatingProfitMargin",
        "netProfitMargin",
        "roe",
        "roa",
        "roic",
        "dividendYield",
        "epsGrowth",
        "bvpsGrowth",
        "ebitdaPerShareGrowth",
        "interestCoverage",
        "equityToAsset",
        "currentRatio",
        "quickRatio",
        "cashToEquity",
        "cashToMarketCap",
        "assetTurnover",
        "revenueToWorkingCapital",
        "daysPayable",
        "nim",
        "netProfitToToi",
        "preProvisionToToi",
        "nonInterestToToi",
        "loanGrowth",
        "liquidityToLiability",
        "provisionCoverage",
    }
)
#: Ratios where a lower value is better.
LOWER_IS_BETTER: frozenset[str] = frozenset(
    {
        "debtEquity",
        "debtAsset",
        "debtToEbitda",
        "payableToEquity",
        "shortOnLongDebt",
        "assetToEquity",
        "daysReceivable",
        "daysInventory",
        "cashConversionCycle",
        "cir",
        "npl",
        "badDebtToAsset",
        "writeoffRate",
    }
)
#: Valuation, per-share and structural funding ratios (neither direction is inherently better).
NEUTRAL: frozenset[str] = frozenset(
    {
        "pe",
        "pb",
        "evToEbitda",
        "eps",
        "bvps",
        "postTaxOnPreTax",
        "preTaxOnEbit",
        "capexToFixedAsset",
        "ldr",
        "lar",
        "loanToEarningAsset",
        "depositToEarningAsset",
    }
)

#: Ratios the adapter normalizes to a 0-100 percentage.
PERCENTAGE_RATIOS: frozenset[str] = frozenset(
    {
        "roe",
        "roa",
        "roic",
        "grossProfitMargin",
        "operatingProfitMargin",
        "netProfitMargin",
        "dividendYield",
        "epsGrowth",
        "bvpsGrowth",
        "ebitdaPerShareGrowth",
        "equityToAsset",
        "cashToEquity",
        "cashToMarketCap",
        "capexToFixedAsset",
        "nim",
        "netProfitToToi",
        "preProvisionToToi",
        "nonInterestToToi",
        "loanGrowth",
        "cir",
        "ldr",
        "lar",
        "loanToEarningAsset",
        "depositToEarningAsset",
        "liquidityToLiability",
        "npl",
        "provisionCoverage",
        "badDebtToAsset",
        "writeoffRate",
    }
)

#: Display unit for every ratio key.
RATIO_UNITS: dict[str, RatioUnit] = {
    **dict.fromkeys(PERCENTAGE_RATIOS, "percent"),
    "pe": "multiple",
    "pb": "multiple",
    "evToEbitda": "multiple",
    "eps": "vnd",
    "bvps": "vnd",
    "postTaxOnPreTax": "multiple",
    "preTaxOnEbit": "multiple",
    "debtEquity": "multiple",
    "debtAsset": "multiple",
    "debtToEbitda": "multiple",
    "payableToEquity": "multiple",
    "shortOnLongDebt": "multiple",
    "interestCoverage": "multiple",
    "assetToEquity": "multiple",
    "currentRatio": "multiple",
    "quickRatio": "multiple",
    "assetTurnover": "multiple",
    "revenueToWorkingCapital": "multiple",
    "daysReceivable": "days",
    "daysInventory": "days",
    "daysPayable": "days",
    "cashConversionCycle": "days",
}

#: Ratios where a non-positive value is not meaningful: excluded from the peer
#: statistics and shown "n/m". A loss-maker has a negative or undefined P/E, not a
#: cheap one.
NON_POSITIVE_IS_NM: frozenset[str] = frozenset({"pe", "pb", "dilutedPe", "evToEbitda"})

#: Display category of each ratio, grouping the scorecard cards.
RatioCategory = Literal[
    "valuation",
    "profitability",
    "growth",
    "solvency",
    "liquidity",
    "efficiency",
    "asset_quality",
]

#: Category display names, published to the UI so it never hardcodes a label.
RATIO_CATEGORY_LABELS: dict[RatioCategory, str] = {
    "valuation": "Valuation",
    "profitability": "Profitability",
    "growth": "Growth",
    "solvency": "Solvency",
    "liquidity": "Liquidity",
    "efficiency": "Efficiency",
    "asset_quality": "Asset quality",
}

#: Short human-readable name of each ratio key.
RATIO_LABELS: dict[str, str] = {
    "pe": "P/E",
    "pb": "P/B",
    "evToEbitda": "EV/EBITDA",
    "dividendYield": "Dividend yield",
    "eps": "EPS",
    "bvps": "BVPS",
    "grossProfitMargin": "Gross margin",
    "operatingProfitMargin": "Operating margin",
    "netProfitMargin": "Net margin",
    "roe": "ROE",
    "roa": "ROA",
    "roic": "ROIC",
    "postTaxOnPreTax": "Net / pre-tax profit",
    "preTaxOnEbit": "Pre-tax / EBIT",
    "epsGrowth": "EPS growth",
    "bvpsGrowth": "BVPS growth",
    "ebitdaPerShareGrowth": "EBITDA/share growth",
    "debtEquity": "Debt/equity",
    "debtAsset": "Debt/assets",
    "debtToEbitda": "Debt/EBITDA",
    "payableToEquity": "Liabilities/equity",
    "shortOnLongDebt": "Short/long debt",
    "interestCoverage": "Interest coverage",
    "equityToAsset": "Equity/assets",
    "assetToEquity": "Assets/equity",
    "currentRatio": "Current ratio",
    "quickRatio": "Quick ratio",
    "cashToEquity": "Cash/equity",
    "cashToMarketCap": "Cash/market cap",
    "assetTurnover": "Asset turnover",
    "revenueToWorkingCapital": "Revenue/working capital",
    "daysReceivable": "DSO (days receivable)",
    "daysInventory": "DIO (days inventory)",
    "daysPayable": "DPO (days payable)",
    "cashConversionCycle": "Cash conversion cycle",
    "capexToFixedAsset": "Capex/fixed assets",
    "nim": "NIM",
    "netProfitToToi": "Net profit/TOI",
    "preProvisionToToi": "PPOP/TOI",
    "nonInterestToToi": "Non-interest/TOI",
    "loanGrowth": "Loan growth",
    "cir": "Cost-to-income (CIR)",
    "ldr": "Loan-to-deposit (LDR)",
    "lar": "Loans/assets (LAR)",
    "loanToEarningAsset": "Loans/earning assets",
    "depositToEarningAsset": "Deposits/earning assets",
    "liquidityToLiability": "Liquid assets/liabilities",
    "npl": "NPL ratio",
    "provisionCoverage": "Provision coverage",
    "badDebtToAsset": "Bad debt/assets",
    "writeoffRate": "Write-off rate",
}

#: Category of each ratio key. Every ratio in every group set has an entry; a key
#: missing here would be a configuration bug, so :func:`ratio_category` raises.
RATIO_CATEGORIES: dict[str, RatioCategory] = {
    "pe": "valuation",
    "pb": "valuation",
    "evToEbitda": "valuation",
    "dividendYield": "valuation",
    "eps": "valuation",
    "bvps": "valuation",
    "grossProfitMargin": "profitability",
    "operatingProfitMargin": "profitability",
    "netProfitMargin": "profitability",
    "roe": "profitability",
    "roa": "profitability",
    "roic": "profitability",
    "postTaxOnPreTax": "profitability",
    "preTaxOnEbit": "profitability",
    "nim": "profitability",
    "netProfitToToi": "profitability",
    "preProvisionToToi": "profitability",
    "nonInterestToToi": "profitability",
    "epsGrowth": "growth",
    "bvpsGrowth": "growth",
    "ebitdaPerShareGrowth": "growth",
    "loanGrowth": "growth",
    "debtEquity": "solvency",
    "debtAsset": "solvency",
    "debtToEbitda": "solvency",
    "payableToEquity": "solvency",
    "shortOnLongDebt": "solvency",
    "interestCoverage": "solvency",
    "equityToAsset": "solvency",
    "assetToEquity": "solvency",
    "currentRatio": "liquidity",
    "quickRatio": "liquidity",
    "cashToEquity": "liquidity",
    "cashToMarketCap": "liquidity",
    "ldr": "liquidity",
    "lar": "liquidity",
    "loanToEarningAsset": "liquidity",
    "depositToEarningAsset": "liquidity",
    "liquidityToLiability": "liquidity",
    "assetTurnover": "efficiency",
    "revenueToWorkingCapital": "efficiency",
    "daysReceivable": "efficiency",
    "daysInventory": "efficiency",
    "daysPayable": "efficiency",
    "cashConversionCycle": "efficiency",
    "capexToFixedAsset": "efficiency",
    "cir": "efficiency",
    "npl": "asset_quality",
    "provisionCoverage": "asset_quality",
    "badDebtToAsset": "asset_quality",
    "writeoffRate": "asset_quality",
}

RatioDirection = Literal["higher", "lower", "neutral"]


def ratio_group_for(sector_name: str | None) -> RatioGroup:
    """Return the peer group implied by an ICB level-2 sector name.

    ``Banks`` uses the bank set, ``Financial Services`` (the securities
    supersector) uses the securities set and ``Insurance`` uses the safe-default
    financial set (ROE, ROA, P/E, P/B): an insurer has no cost-of-goods margin, no
    working-capital liquidity and no SSI-published combined ratio, so the full
    general set would be mostly null. Every other sector, including real estate,
    uses the general set.
    """
    if not sector_name:
        return "general"
    normalized = sector_name.strip()
    if normalized in BANK_SECTORS:
        return "banks"
    if normalized in SECURITIES_SECTORS:
        return "securities"
    if normalized in INSURANCE_SECTORS:
        return "insurance"
    return "general"


def ratio_set_for(sector_name: str | None) -> tuple[str, ...]:
    """Return the ratio keys relevant to a ticker's sector group."""
    return RATIO_SETS[ratio_group_for(sector_name)]


def trim_ratios(
    ratios: dict[str, float | None], sector_name: str | None
) -> dict[str, float | None]:
    """Return only the ratios that matter for ``sector_name``'s group.

    Missing keys become ``None`` so a consumer can always read every group ratio.
    """
    return {key: ratios.get(key) for key in ratio_set_for(sector_name)}


def direction_for(ratio: str) -> RatioDirection:
    """Return whether higher, lower or neither direction is "better" for ``ratio``."""
    if ratio in HIGHER_IS_BETTER:
        return "higher"
    if ratio in LOWER_IS_BETTER:
        return "lower"
    return "neutral"


def ratio_label(ratio: str) -> str:
    """Return the short display name of ``ratio`` (falls back to the raw key)."""
    return RATIO_LABELS.get(ratio, ratio)


def ratio_category(ratio: str) -> RatioCategory:
    """Return the display category of ``ratio``.

    Raises:
        KeyError: When ``ratio`` has no category, which means the ratio sets and the
            metadata tables disagree (a configuration bug, not user input).
    """
    return RATIO_CATEGORIES[ratio]


def category_label(category: RatioCategory) -> str:
    """Return the display name of a ratio category."""
    return RATIO_CATEGORY_LABELS[category]


def is_percentage_ratio(ratio: str) -> bool:
    """Return True when ``ratio`` is a 0-100 percentage (else it is a multiple/days/VND)."""
    return ratio in PERCENTAGE_RATIOS


def ratio_unit(ratio: str) -> RatioUnit:
    """Return the display unit of ``ratio`` (defaults to ``multiple``)."""
    return RATIO_UNITS.get(ratio, "multiple")


def include_in_stats(ratio: str, value: float | None) -> bool:
    """Return whether ``value`` participates in the peer statistics for ``ratio``.

    A missing value is always excluded. For P/E and P/B (and diluted P/E) a
    non-positive value is not meaningful and is excluded too ("n/m"); every other
    ratio keeps negative values because they are meaningful (a loss-making company
    has a negative ROE).
    """
    if value is None:
        return False
    if ratio in NON_POSITIVE_IS_NM:
        return value > 0.0
    return True


def percentile(sorted_values: Sequence[float], pct: float) -> float:
    """Return the ``pct``-th percentile of an already-sorted, non-empty sequence.

    Uses the nearest-rank method (rank = ceil(pct/100 * n), 1-based), which is simple
    to reproduce by hand and stable for small peer sets.
    """
    if not sorted_values:
        raise ValueError("percentile of an empty sequence")
    if pct <= 0:
        return sorted_values[0]
    if pct >= 100:
        return sorted_values[-1]
    rank = max(1, math.ceil(pct / 100.0 * len(sorted_values)))
    return sorted_values[rank - 1]


def winsorized_mean(
    values: Sequence[float], *, lower: float = 5.0, upper: float = 95.0
) -> float | None:
    """Return the mean after clipping to the ``lower``/``upper`` percentiles.

    The spec's "winsorized mean (5th/95th percentile)" is a mean with extreme values
    pulled in to the 5th and 95th percentiles, so one outlier cannot move the peer
    average. Returns ``None`` for an empty sequence.
    """
    if not values:
        return None
    ordered = sorted(values)
    low = percentile(ordered, lower)
    high = percentile(ordered, upper)
    return fmean(min(max(value, low), high) for value in ordered)


def percentile_rank(values: Sequence[float], value: float) -> float:
    """Return ``value``'s percentile rank (0-100) among ``values``.

    The rank is the fraction of peers strictly below ``value`` over ``n - 1``, so the
    best of many peers is 100 and the worst is 0. A single peer is 100.
    """
    n = len(values)
    if n == 0:
        return 0.0
    if n == 1:
        return 100.0
    below = sum(1 for peer in values if peer < value)
    return below / (n - 1) * 100.0


__all__ = [
    "BANK_RATIOS",
    "BANK_SECTORS",
    "GENERAL_RATIOS",
    "HIGHER_IS_BETTER",
    "INSURANCE_RATIOS",
    "INSURANCE_SECTORS",
    "LOWER_IS_BETTER",
    "NEUTRAL",
    "NON_POSITIVE_IS_NM",
    "PERCENTAGE_RATIOS",
    "RATIO_CATEGORIES",
    "RATIO_CATEGORY_LABELS",
    "RATIO_LABELS",
    "RATIO_SETS",
    "RATIO_UNITS",
    "SECURITIES_RATIOS",
    "SECURITIES_SECTORS",
    "RatioCategory",
    "RatioDirection",
    "RatioGroup",
    "RatioUnit",
    "category_label",
    "direction_for",
    "include_in_stats",
    "is_percentage_ratio",
    "percentile",
    "percentile_rank",
    "ratio_category",
    "ratio_group_for",
    "ratio_label",
    "ratio_set_for",
    "ratio_unit",
    "trim_ratios",
    "winsorized_mean",
]
