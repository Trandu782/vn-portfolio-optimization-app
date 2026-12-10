import assert from "node:assert/strict";
import { test } from "node:test";

import type { PriceRangeWindow, TickerPriceRange } from "./api";
import {
  computeMarkerPercent,
  computeRefMarkerPercent,
  formatRangePositionPct,
  formatRangePrice,
  formatSignedPctValue,
  priceStatusStyle,
  sortPriceRangeItems,
} from "./price-range.ts";

function makeWin(
  overrides: Partial<PriceRangeWindow> = {},
): PriceRangeWindow {
  return {
    low: 10_000,
    high: 20_000,
    close: 15_000,
    position: 0.5,
    pct_above_low: 50,
    pct_below_high: 25,
    sessions_used: 252,
    window_sessions: 252,
    start_date: "2025-12-01",
    end_date: "2026-12-10",
    ...overrides,
  };
}

test("formatRangePrice and formatSignedPctValue handle null and numbers", () => {
  assert.equal(formatRangePrice(96_500), "96,500 VND");
  assert.equal(formatRangePrice(96_500, { withUnit: false }), "96,500");
  assert.equal(formatRangePrice(null), "\u2014");
  assert.equal(formatSignedPctValue(1.524), "+1.52%");
  assert.equal(formatSignedPctValue(-0.85), "-0.85%");
  assert.equal(formatSignedPctValue(0), "0.00%");
  assert.equal(formatSignedPctValue(undefined), "\u2014");
});

test("computeMarkerPercent and computeRefMarkerPercent handle normal and flat bars", () => {
  assert.equal(computeMarkerPercent(makeWin({ position: 0.75 })), 75);
  assert.equal(computeMarkerPercent(makeWin({ position: null })), 50);
  assert.equal(formatRangePositionPct(makeWin({ position: 0.75 })), "75%");
  assert.equal(
    formatRangePositionPct(makeWin({ low: 10_000, high: 10_000, position: null })),
    "0.0% spread (flat)",
  );

  assert.equal(
    computeRefMarkerPercent(makeWin({ low: 10_000, high: 20_000 }), 12_500),
    25,
  );
  assert.equal(
    computeRefMarkerPercent(makeWin({ low: 10_000, high: 10_000 }), 10_000),
    null,
  );
  assert.equal(
    computeRefMarkerPercent(makeWin({ low: 10_000, high: 20_000 }), null),
    null,
  );
});

test("priceStatusStyle maps VN market colors", () => {
  assert.equal(priceStatusStyle("ceiling").label, "Ceiling");
  assert.equal(priceStatusStyle("floor").label, "Floor");
  assert.equal(priceStatusStyle("ref").label, "Reference");
  assert.equal(priceStatusStyle("up").label, "Up");
  assert.equal(priceStatusStyle("down").label, "Down");
});

test("sortPriceRangeItems sorts by symbol, close, 1D%, and 52W position with nulls last", () => {
  const items: TickerPriceRange[] = [
    {
      symbol: "VCB",
      latest_close: 90_000,
      change_1d_pct: -1.0,
      windows: { "1y": makeWin({ position: 0.2 }) },
    },
    {
      symbol: "FPT",
      latest_close: 120_000,
      change_1d_pct: 3.5,
      windows: { "1y": makeWin({ position: 0.9 }) },
    },
    {
      symbol: "ACB",
      latest_close: null,
      change_1d_pct: null,
      windows: { "1y": makeWin({ position: null }) },
    },
  ];

  assert.deepEqual(
    sortPriceRangeItems(items, "position_1y", "desc").map((i) => i.symbol),
    ["FPT", "VCB", "ACB"],
  );
  assert.deepEqual(
    sortPriceRangeItems(items, "position_1y", "asc").map((i) => i.symbol),
    ["VCB", "FPT", "ACB"],
  );
  assert.deepEqual(
    sortPriceRangeItems(items, "symbol", "asc").map((i) => i.symbol),
    ["ACB", "FPT", "VCB"],
  );
  assert.deepEqual(
    sortPriceRangeItems(items, "change_1d_pct", "desc").map((i) => i.symbol),
    ["FPT", "VCB", "ACB"],
  );
  assert.deepEqual(
    sortPriceRangeItems(items, "latest_close", "asc").map((i) => i.symbol),
    ["VCB", "FPT", "ACB"],
  );
});
