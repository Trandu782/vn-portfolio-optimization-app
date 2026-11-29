import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BACKTEST_NUMERIC_BOUNDS,
  buildBootstrapChartData,
  buildEquityChartData,
  buildPortfolioWeightRows,
  buildPrecomputedReturns,
  buildSectorAllocationRows,
  buildWeightTimelineData,
  clampBoundedInt,
  equalSplitWeightRows,
  normalizeWeightRowsTo100,
  resolveBoundedInt,
  rowsFromWeightsMap,
  validateCustomWeightRows,
} from "./helpers.ts";
import {
  type BacktestResponse,
  type BootstrapResponse,
  METHOD_DETAILS,
  METHOD_TABS,
  buildBacktestTakeaway,
  buildBootstrapTakeaway,
} from "./glossary.ts";

const SAMPLE_METRICS = {
  cagr: 0.14,
  annualized_volatility: 0.18,
  sharpe: 0.61,
  max_drawdown: 0.15,
  annual_turnover: 0.45,
  total_cost_drag: 0.008,
  in_sample_sharpe: 1.15,
  in_sample_cagr: 0.22,
};

const SAMPLE_BACKTEST: BacktestResponse = {
  kind: "backtest",
  method_id: "chronological_split",
  method_name: "Train / Test Split (Chronological)",
  oos_start: "2024-06-01",
  oos_end: "2025-06-01",
  dates: ["2024-06-01", "2024-06-02"],
  strategies: [
    {
      id: "max_sharpe",
      label: "Max Sharpe",
      dates: ["2024-06-01", "2024-06-02"],
      gross_growth: [101, 102],
      net_growth: [100.8, 101.8],
      gross_drawdown: [0, 0],
      net_drawdown: [0, 0],
      gross_metrics: SAMPLE_METRICS,
      net_metrics: SAMPLE_METRICS,
    },
  ],
  baselines: [
    {
      id: "buy_and_hold_equal",
      label: "Buy & Hold (1/N)",
      dates: ["2024-06-01", "2024-06-02"],
      gross_growth: [100.5, 101],
      net_growth: [100.3, 100.8],
      gross_drawdown: [0, 0],
      net_drawdown: [0, 0],
      gross_metrics: { ...SAMPLE_METRICS, cagr: 0.10, in_sample_sharpe: null, in_sample_cagr: null },
      net_metrics: { ...SAMPLE_METRICS, cagr: 0.10, in_sample_sharpe: null, in_sample_cagr: null },
    },
  ],
  warnings: [],
  rebalance_dates: ["2024-06-01"],
  assumptions: {
    brokerage_fee_rate: 0.0015,
    risk_free_rate: 0.03,
  },
  used_precomputed_returns: true,
};

describe("backtest helpers", () => {
  it("builds plain-English takeaway with in-sample drop notice", () => {
    const text = buildBacktestTakeaway(SAMPLE_BACKTEST, "max_sharpe", "net");
    assert.match(text, /Max Sharpe/);
    assert.match(text, /outperformed Buy & Hold/i);
    assert.match(text, /over-fitting/i);
  });

  it("extracts precomputed returns subset for selected symbols", () => {
    const payload = buildPrecomputedReturns(
      {
        dates: ["2024-01-01", "2024-01-02"],
        columns: ["VNM", "ZZZ", "FPT"],
        data: [
          [0.01, 0.02, -0.01],
          [0.0, null, 0.015],
        ],
      },
      ["FPT", "VNM"],
    );
    assert.ok(payload);
    assert.deepEqual(payload.columns, ["FPT", "VNM"]);
    assert.deepEqual(payload.data[1], [0.015, 0.0]);
  });

  it("builds equity chart rows for net and gross modes", () => {
    const netRows = buildEquityChartData(SAMPLE_BACKTEST, "net");
    assert.equal(netRows[0].max_sharpe, 100.8);
    const grossRows = buildEquityChartData(SAMPLE_BACKTEST, "gross");
    assert.equal(grossRows[0].max_sharpe, 101);
  });

  it("builds bootstrap takeaway and fan chart band heights", () => {
    const boot: BootstrapResponse = {
      kind: "bootstrap",
      method_id: "block_bootstrap",
      method_name: "Stress-Test Resampling",
      num_paths: 1000,
      expected_block_length: 20,
      horizon_days: 2,
      seed: 42,
      growth_bands: {
        days: [1, 2],
        p5: [95, 92],
        p25: [98, 97],
        p50: [100, 102],
        p75: [102, 106],
        p95: [105, 112],
        equal_weight_p50: [100, 101],
      },
      sharpe: { p5: -0.2, p50: 0.7, p95: 1.5 },
      cagr: { p5: -0.05, p50: 0.12, p95: 0.30 },
      volatility: { p5: 0.12, p50: 0.18, p95: 0.25 },
      max_drawdown: { p5: 0.06, p50: 0.14, p95: 0.28 },
      win_rate_vs_equal_weight: 0.64,
      warnings: [],
      assumptions: {
        brokerage_fee_rate: 0.0015,
        risk_free_rate: 0.03,
      },
      used_precomputed_returns: true,
      portfolio_label: "Selected Mix (w*)",
    };
    const msg = buildBootstrapTakeaway(boot);
    assert.match(msg, /64%/);
    const rows = buildBootstrapChartData(boot);
    assert.equal(rows[1].bandOuterBase, 92);
    assert.equal(rows[1].bandOuterHeight, 20);
  });

  it("provides non-empty detail content for every method tab", () => {
    for (const tab of METHOD_TABS) {
      const detail = METHOD_DETAILS[tab.id];
      assert.ok(detail, `Missing METHOD_DETAILS entry for ${tab.id}`);
      assert.ok(detail.title.trim().length > 0);
      assert.ok(detail.purpose.trim().length > 0);
      assert.ok(detail.usage.trim().length > 0);
      assert.ok(detail.example.trim().length > 0);
    }
  });

  it("builds portfolio weight rows with sorting and hideZero filtering", () => {
    const cols = [
      { id: "min_variance", label: "Min Variance", weights: { FPT: 0.4, VNM: 0.6, ACB: 0 } },
      { id: "max_sharpe", label: "Max Sharpe", weights: { FPT: 0.7, VNM: 0.3, ACB: 0 } },
    ];
    const hidden = buildPortfolioWeightRows(cols, "max_sharpe", { FPT: "Tech", VNM: "Consumer" }, true);
    assert.equal(hidden.activeCount, 2);
    assert.equal(hidden.hiddenZeroCount, 1);
    assert.deepEqual(hidden.rows.map((r) => r.symbol), ["FPT", "VNM"]);

    const shown = buildPortfolioWeightRows(cols, "max_sharpe", { FPT: "Tech" }, false);
    assert.equal(shown.rows.length, 3);
    assert.equal(shown.rows[2].sector, "Unknown");
  });

  it("aggregates sector allocation rows sorted descending", () => {
    const sectors = { FPT: "Tech", CMG: "Tech", VNM: "Consumer" };
    const rows = buildSectorAllocationRows({ FPT: 0.4, CMG: 0.2, VNM: 0.4, ACB: 0 }, sectors);
    assert.deepEqual(rows, [
      { sector: "Tech", weight: 0.6000000000000001 },
      { sector: "Consumer", weight: 0.4 },
    ]);
  });

  it("builds weight timeline with Other bucket when > 7 active tickers", () => {
    const weights: Record<string, number> = {
      S1: 0.2, S2: 0.15, S3: 0.15, S4: 0.12, S5: 0.1, S6: 0.1, S7: 0.08, S8: 0.05, S9: 0.05,
    };
    const timeline = buildWeightTimelineData({
      id: "max_sharpe",
      label: "Max Sharpe",
      dates: ["2024-01-02"],
      gross_growth: [100],
      net_growth: [100],
      gross_drawdown: [0],
      net_drawdown: [0],
      gross_metrics: SAMPLE_METRICS,
      net_metrics: SAMPLE_METRICS,
      weight_snapshots: [{ date: "2024-01-02", weights }],
      average_weights: weights,
    });
    assert.equal(timeline.keys.length, 8);
    assert.equal(timeline.keys[7], "Other");
    assert.equal(timeline.rows[0].Other, 10);
  });
});

describe("backtest numeric bounds", () => {
  it("falls back to defaultValue for empty or whitespace strings", () => {
    assert.equal(resolveBoundedInt("", BACKTEST_NUMERIC_BOUNDS.lookbackDays), 252);
    assert.equal(resolveBoundedInt("   ", BACKTEST_NUMERIC_BOUNDS.expectedBlockLength), 20);
    assert.equal(resolveBoundedInt("", BACKTEST_NUMERIC_BOUNDS.numPaths), 1000);
    assert.equal(resolveBoundedInt("  ", BACKTEST_NUMERIC_BOUNDS.horizonDays), 252);
  });

  it("clamps below-min and above-max values to bounds", () => {
    assert.equal(resolveBoundedInt("5", BACKTEST_NUMERIC_BOUNDS.horizonDays), 20);
    assert.equal(resolveBoundedInt("5000", BACKTEST_NUMERIC_BOUNDS.horizonDays), 1260);
    assert.equal(resolveBoundedInt("1", BACKTEST_NUMERIC_BOUNDS.expectedBlockLength), 2);
    assert.equal(resolveBoundedInt("999", BACKTEST_NUMERIC_BOUNDS.expectedBlockLength), 126);
    assert.equal(resolveBoundedInt("10", BACKTEST_NUMERIC_BOUNDS.lookbackDays), 60);
    assert.equal(resolveBoundedInt("900", BACKTEST_NUMERIC_BOUNDS.lookbackDays), 756);
    assert.equal(resolveBoundedInt("50", BACKTEST_NUMERIC_BOUNDS.numPaths), 100);
    assert.equal(resolveBoundedInt("9000", BACKTEST_NUMERIC_BOUNDS.numPaths), 5000);
  });

  it("preserves in-range values without forcing step rounding", () => {
    assert.equal(resolveBoundedInt("500", BACKTEST_NUMERIC_BOUNDS.horizonDays), 500);
    assert.equal(resolveBoundedInt("250", BACKTEST_NUMERIC_BOUNDS.numPaths), 250);
  });

  it("rounds decimals to nearest integer before clamping", () => {
    assert.equal(resolveBoundedInt("252.6", BACKTEST_NUMERIC_BOUNDS.horizonDays), 253);
    assert.equal(resolveBoundedInt("252.4", BACKTEST_NUMERIC_BOUNDS.horizonDays), 252);
  });

  it("falls back to defaultValue for invalid or non-finite values", () => {
    assert.equal(resolveBoundedInt("abc", BACKTEST_NUMERIC_BOUNDS.horizonDays), 252);
    assert.equal(resolveBoundedInt("NaN", BACKTEST_NUMERIC_BOUNDS.numPaths), 1000);
    assert.equal(clampBoundedInt(Number.NaN, BACKTEST_NUMERIC_BOUNDS.lookbackDays), 252);
    assert.equal(clampBoundedInt(Number.POSITIVE_INFINITY, BACKTEST_NUMERIC_BOUNDS.expectedBlockLength), 20);
    assert.equal(clampBoundedInt(19.6, BACKTEST_NUMERIC_BOUNDS.horizonDays), 20);
    assert.equal(clampBoundedInt(5000, BACKTEST_NUMERIC_BOUNDS.horizonDays), 1260);
  });
});

describe("custom stress-test weight helpers", () => {
  it("validates weights within 99.5%-100.5% tolerance and excludes 0% rows from activeSymbols", () => {
    const valid = validateCustomWeightRows([
      { symbol: "FPT", weight_percent: 50.2 },
      { symbol: "VNM", weight_percent: 50.0 },
      { symbol: "ACB", weight_percent: 0 },
    ]);
    assert.equal(valid.valid, true);
    assert.deepEqual(valid.activeSymbols, ["FPT", "VNM"]);
    assert.ok(Math.abs(valid.normalizedTargetWeights.FPT - 50.2 / 100.2) < 1e-9);
    assert.equal(valid.normalizedTargetWeights.ACB, undefined);

    const tooLow = validateCustomWeightRows([
      { symbol: "FPT", weight_percent: 50 },
      { symbol: "VNM", weight_percent: 49.4 },
    ]);
    assert.equal(tooLow.valid, false);
    assert.ok(tooLow.error?.includes("99.4%"));
  });

  it("rejects more than 30 active tickers", () => {
    const rows = Array.from({ length: 31 }, (_, i) => ({
      symbol: `S${i + 1}`,
      weight_percent: 100 / 31,
    }));
    const res = validateCustomWeightRows(rows, 30);
    assert.equal(res.valid, false);
    assert.ok(res.error?.includes("maximum allowed is 30"));
  });

  it("normalizes weights to exact 100.00% and computes clean equal splits", () => {
    const normalized = normalizeWeightRowsTo100([
      { symbol: "FPT", weight_percent: 30 },
      { symbol: "VNM", weight_percent: 30 },
      { symbol: "ACB", weight_percent: 0 },
    ]);
    assert.deepEqual(normalized, [
      { symbol: "FPT", weight_percent: 50 },
      { symbol: "VNM", weight_percent: 50 },
      { symbol: "ACB", weight_percent: 0 },
    ]);

    const split = equalSplitWeightRows(["FPT", "VNM", "ACB"]);
    const sum = split.reduce((acc, r) => acc + r.weight_percent, 0);
    assert.equal(Math.round(sum * 100) / 100, 100);
    assert.equal(split[0].weight_percent, 33.34);
  });

  it("converts weight maps into sorted percentage rows omitting zero entries", () => {
    const rows = rowsFromWeightsMap({ ACB: 0.2, FPT: 0.5, VNM: 0.3, HPG: 0 });
    assert.deepEqual(rows, [
      { symbol: "FPT", weight_percent: 50 },
      { symbol: "VNM", weight_percent: 30 },
      { symbol: "ACB", weight_percent: 20 },
    ]);
  });
});
