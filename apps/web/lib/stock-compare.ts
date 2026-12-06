/**
 * Pure helpers for the Step 1 Selected-Stocks vs Benchmark comparison panel.
 *
 * Zero React/DOM/npm dependencies so it runs directly under `node --test`.
 */

export const DEFAULT_VISIBLE_STOCKS = 8;

export type CompareSortKey =
  | "symbol"
  | "total_return"
  | "excess_return"
  | "annualized_return"
  | "volatility"
  | "max_drawdown"
  | "beta";

const STOCK_SERIES_PALETTE = [
  "#2563eb",
  "#16a34a",
  "#ea580c",
  "#7c3aed",
  "#0891b2",
  "#ca8a04",
  "#dc2626",
  "#4f46e5",
  "#059669",
  "#db2777",
  "#65a30d",
  "#0284c7",
] as const;

/**
 * Convert a growth-of-100 series (`[100, 112.5]`) into base-0% points (`[0, 12.5]`).
 */
export function growthToNormalizedPctPoints(
  dates: readonly string[],
  growth: readonly number[],
): Array<{ date: string; value: number }> {
  const count = Math.min(dates.length, growth.length);
  const points: Array<{ date: string; value: number }> = [];
  for (let i = 0; i < count; i += 1) {
    const raw = growth[i]!;
    const value = Math.round((raw - 100) * 1e6) / 1e6;
    points.push({ date: dates[i]!, value });
  }
  return points;
}

/**
 * Build initial line visibility: shows up to `limit` individual stocks while hiding
 * extras when `symbols.length > limit`. Keeps `"benchmark"` and `"equal_weight"` visible.
 */
export function initialHiddenStockSeries(
  symbols: readonly string[],
  limit = DEFAULT_VISIBLE_STOCKS,
): Record<string, boolean> {
  const hidden: Record<string, boolean> = {};
  symbols.forEach((symbol, index) => {
    hidden[symbol] = index >= limit;
  });
  return hidden;
}

/**
 * Sort stock comparison rows by the selected column without mutating `stocks`.
 * Null numeric values (such as unavailable `beta`) always sort last.
 */
export function sortComparisonStocks<
  T extends {
    symbol: string;
    total_return: number;
    excess_return: number;
    annualized_return: number;
    volatility: number;
    max_drawdown: number;
    beta: number | null;
  },
>(stocks: readonly T[], sortBy: CompareSortKey, direction: "asc" | "desc"): T[] {
  const factor = direction === "asc" ? 1 : -1;
  return [...stocks].sort((a, b) => {
    if (sortBy === "symbol") {
      return a.symbol.localeCompare(b.symbol) * factor;
    }
    const av = a[sortBy];
    const bv = b[sortBy];
    if (av === null && bv === null) {
      return a.symbol.localeCompare(b.symbol);
    }
    if (av === null) {
      return 1;
    }
    if (bv === null) {
      return -1;
    }
    const diff = av - bv;
    if (diff !== 0) {
      return diff * factor;
    }
    return a.symbol.localeCompare(b.symbol);
  });
}

/**
 * Return a deterministic palette color for a stock line at position `index`.
 */
export function stockSeriesColor(index: number): string {
  const safeIndex = Math.abs(Math.trunc(index));
  return STOCK_SERIES_PALETTE[safeIndex % STOCK_SERIES_PALETTE.length]!;
}
