/**
 * Pure helpers for Fireant-style price range bars and sortable range tables.
 * Zero React/DOM dependencies so unit tests run directly under `node --test`.
 */

import type { PriceRangeWindow, PriceStatus, TickerPriceRange } from "./api";

export type PriceRangeSortKey =
  | "symbol"
  | "latest_close"
  | "change_1d_pct"
  | "position_1y";

export interface PriceStatusStyle {
  label: string;
  markerColor: string;
  textColor: string;
}

const STATUS_STYLES: Record<PriceStatus, PriceStatusStyle> = {
  ceiling: {
    label: "Ceiling",
    markerColor: "#9333ea",
    textColor: "#a855f7",
  },
  up: {
    label: "Up",
    markerColor: "#16a34a",
    textColor: "var(--positive)",
  },
  ref: {
    label: "Reference",
    markerColor: "#ca8a04",
    textColor: "#ca8a04",
  },
  down: {
    label: "Down",
    markerColor: "#dc2626",
    textColor: "var(--negative)",
  },
  floor: {
    label: "Floor",
    markerColor: "#0891b2",
    textColor: "#06b6d4",
  },
};

const NEUTRAL_STATUS_STYLE: PriceStatusStyle = {
  label: "Neutral",
  markerColor: "var(--accent)",
  textColor: "var(--fg-secondary)",
};

/** Return VN market color tokens for a 1D price status. */
export function priceStatusStyle(
  status: PriceStatus | null | undefined,
): PriceStatusStyle {
  if (!status) return NEUTRAL_STATUS_STYLE;
  return STATUS_STYLES[status] ?? NEUTRAL_STATUS_STYLE;
}

/** Format a VND stock price with thousands separators (e.g. "96,500 VND"). */
export function formatRangePrice(
  value: number | null | undefined,
  { withUnit = true }: { withUnit?: boolean } = {},
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "\u2014";
  }
  const formatted = Math.round(value).toLocaleString("en-US");
  return withUnit ? `${formatted} VND` : formatted;
}

/** Format a 0-100 percentage change with explicit sign (e.g. "+1.52%"). */
export function formatSignedPctValue(
  value: number | null | undefined,
  digits = 2,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "\u2014";
  }
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(digits)}%`;
}

/**
 * Compute marker position in `[0, 100]` along a range bar.
 * When `low == high` (`position === null`), centers the marker at `50%`.
 */
export function computeMarkerPercent(window: PriceRangeWindow): number {
  if (
    window.position === null ||
    window.position === undefined ||
    !Number.isFinite(window.position)
  ) {
    return 50;
  }
  return Math.min(100, Math.max(0, window.position * 100));
}

/**
 * Compute the 1D reference-price tick position in `[0, 100]`, or `null` when
 * `refPrice` is unavailable or `high <= low`.
 */
export function computeRefMarkerPercent(
  window: PriceRangeWindow,
  refPrice: number | null | undefined,
): number | null {
  if (
    refPrice === null ||
    refPrice === undefined ||
    !Number.isFinite(refPrice) ||
    window.high <= window.low
  ) {
    return null;
  }
  const pct = ((refPrice - window.low) / (window.high - window.low)) * 100;
  return Math.min(100, Math.max(0, pct));
}

/** Format the normalized position in range as `0%`–`100%` (or `50% (flat)` when `low == high`). */
export function formatRangePositionPct(window: PriceRangeWindow): string {
  if (
    window.position === null ||
    window.position === undefined ||
    !Number.isFinite(window.position)
  ) {
    return "0.0% spread (flat)";
  }
  return `${Math.round(window.position * 100)}%`;
}

function numericSortValue(
  item: TickerPriceRange,
  key: Exclude<PriceRangeSortKey, "symbol">,
): number | null {
  if (key === "latest_close") {
    return item.latest_close ?? null;
  }
  if (key === "change_1d_pct") {
    return item.change_1d_pct ?? null;
  }
  const win1y = item.windows?.["1y"];
  if (!win1y) return null;
  return win1y.position ?? null;
}

/** Sort price range rows without mutating input; null values always sort last. */
export function sortPriceRangeItems(
  items: readonly TickerPriceRange[],
  sortBy: PriceRangeSortKey,
  direction: "asc" | "desc",
): TickerPriceRange[] {
  const factor = direction === "asc" ? 1 : -1;
  return [...items].sort((a, b) => {
    if (sortBy === "symbol") {
      return a.symbol.localeCompare(b.symbol) * factor;
    }
    const av = numericSortValue(a, sortBy);
    const bv = numericSortValue(b, sortBy);
    if (av === null && bv === null) {
      return a.symbol.localeCompare(b.symbol);
    }
    if (av === null) return 1;
    if (bv === null) return -1;
    const diff = av - bv;
    if (diff !== 0) return diff * factor;
    return a.symbol.localeCompare(b.symbol);
  });
}
