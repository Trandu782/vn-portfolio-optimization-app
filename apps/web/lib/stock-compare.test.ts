import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DEFAULT_VISIBLE_STOCKS,
  growthToNormalizedPctPoints,
  initialHiddenStockSeries,
  sortComparisonStocks,
  stockSeriesColor,
} from "./stock-compare.ts";

test("growthToNormalizedPctPoints converts growth-of-100 values to base-0% points", () => {
  assert.deepEqual(
    growthToNormalizedPctPoints(["2025-01-02", "2025-01-03"], [100, 112.5]),
    [
      { date: "2025-01-02", value: 0 },
      { date: "2025-01-03", value: 12.5 },
    ],
  );
});

test("initialHiddenStockSeries keeps up to 8 stocks visible and hides extras", () => {
  assert.equal(DEFAULT_VISIBLE_STOCKS, 8);

  const five = ["AAA", "BBB", "CCC", "DDD", "EEE"];
  const hiddenFive = initialHiddenStockSeries(five);
  for (const sym of five) {
    assert.equal(hiddenFive[sym] ?? false, false);
  }
  assert.equal(hiddenFive.benchmark ?? false, false);
  assert.equal(hiddenFive.equal_weight ?? false, false);

  const ten = ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9", "S10"];
  const hiddenTen = initialHiddenStockSeries(ten);
  for (const sym of ten.slice(0, 8)) {
    assert.equal(hiddenTen[sym] ?? false, false);
  }
  assert.equal(hiddenTen.S9, true);
  assert.equal(hiddenTen.S10, true);
  assert.equal(hiddenTen.benchmark ?? false, false);
  assert.equal(hiddenTen.equal_weight ?? false, false);
});

test("sortComparisonStocks sorts numerically and alphabetically with null beta always last and without mutating input", () => {
  const input = [
    {
      symbol: "VNM",
      total_return: 0.12,
      excess_return: -0.03,
      annualized_return: 0.1,
      volatility: 0.18,
      max_drawdown: 0.11,
      beta: 0.85,
    },
    {
      symbol: "FPT",
      total_return: 0.35,
      excess_return: 0.2,
      annualized_return: 0.28,
      volatility: 0.22,
      max_drawdown: 0.14,
      beta: null,
    },
    {
      symbol: "ACB",
      total_return: 0.2,
      excess_return: 0.05,
      annualized_return: 0.16,
      volatility: 0.2,
      max_drawdown: 0.09,
      beta: 1.15,
    },
  ];
  const snapshot = structuredClone(input);

  const byExcessDesc = sortComparisonStocks(input, "excess_return", "desc");
  assert.deepEqual(
    byExcessDesc.map((s) => s.symbol),
    ["FPT", "ACB", "VNM"],
  );
  assert.deepEqual(input, snapshot);

  const byBetaAsc = sortComparisonStocks(input, "beta", "asc");
  assert.deepEqual(
    byBetaAsc.map((s) => s.symbol),
    ["VNM", "ACB", "FPT"],
  );

  const byBetaDesc = sortComparisonStocks(input, "beta", "desc");
  assert.deepEqual(
    byBetaDesc.map((s) => s.symbol),
    ["ACB", "VNM", "FPT"],
  );

  const bySymbolAsc = sortComparisonStocks(input, "symbol", "asc");
  assert.deepEqual(
    bySymbolAsc.map((s) => s.symbol),
    ["ACB", "FPT", "VNM"],
  );

  assert.equal(typeof stockSeriesColor(0), "string");
  assert.equal(stockSeriesColor(0), stockSeriesColor(12));
});
