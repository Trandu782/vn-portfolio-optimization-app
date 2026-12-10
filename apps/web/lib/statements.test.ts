import assert from "node:assert/strict";
import { test } from "node:test";

import type { FinancialStatementsResponse, StatementLineItemSpec } from "./api";
import {
  DEFAULT_STATEMENT_LIMIT,
  STATEMENT_LIMIT_OPTIONS,
  defaultChartItemKey,
  extractStatementChartSeries,
  formatBillionVnd,
  formatGrowthSubvalue,
  groupLineItemsBySection,
  statementsViewState,
} from "./statements.ts";

const SAMPLE_SPECS: StatementLineItemSpec[] = [
  {
    key: "revenue",
    label_en: "Net Revenue",
    label_vi: "Doanh thu thu\u1ea7n",
    section: "Revenue",
    order: 10,
    is_subtotal: false,
    unit: "billion_vnd",
    yoy_key: "yearRevenueGrowth",
    qoq_key: "quarterRevenueGrowth",
  },
  {
    key: "grossProfit",
    label_en: "Gross Profit",
    label_vi: "L\u1ee3i nhu\u1eadn g\u1ed9p",
    section: "Revenue",
    order: 20,
    is_subtotal: true,
    unit: "billion_vnd",
  },
  {
    key: "shareHolderIncome",
    label_en: "Net Income",
    label_vi: "LNST c\u1ed5 \u0111\u00f4ng",
    section: "Net Income",
    order: 30,
    is_subtotal: true,
    unit: "billion_vnd",
  },
];

test("statement defaults and Billion VND / growth formatters", () => {
  assert.equal(DEFAULT_STATEMENT_LIMIT.annual, 5);
  assert.equal(DEFAULT_STATEMENT_LIMIT.quarter, 8);
  assert.deepEqual(STATEMENT_LIMIT_OPTIONS.annual, [5, 8, 12]);
  assert.deepEqual(STATEMENT_LIMIT_OPTIONS.quarter, [4, 8, 12]);

  assert.equal(formatBillionVnd(70_100.4), "70,100");
  assert.equal(formatBillionVnd(45.26), "45.3");
  assert.equal(formatBillionVnd(null), "\u2014");

  assert.equal(formatGrowthSubvalue(11.64, "YoY"), "+11.6% YoY");
  assert.equal(formatGrowthSubvalue(-3.61, "QoQ"), "-3.6% QoQ");
  assert.equal(formatGrowthSubvalue(0, "YoY"), "0.0% YoY");
  assert.equal(formatGrowthSubvalue(null, "YoY"), null);
});

test("groupLineItemsBySection and defaultChartItemKey", () => {
  const groups = groupLineItemsBySection(SAMPLE_SPECS);
  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.section, "Revenue");
  assert.equal(groups[0]?.items.length, 2);
  assert.equal(groups[1]?.section, "Net Income");

  assert.equal(defaultChartItemKey("income_statement", SAMPLE_SPECS), "revenue");
  assert.equal(
    defaultChartItemKey("balance_sheet", [
      {
        key: "totalAsset",
        label_en: "Total Assets",
        label_vi: "T\u1ed5ng t\u00e0i s\u1ea3n",
        section: "Assets",
        order: 10,
        is_subtotal: true,
        unit: "billion_vnd",
      },
    ]),
    "totalAsset",
  );
});

test("extractStatementChartSeries and statementsViewState", () => {
  const payload: FinancialStatementsResponse = {
    symbol: "FPT",
    sector: "Technology",
    template_group: "non_bank",
    statement_type: "income_statement",
    period_type: "annual",
    unit: "billion_vnd",
    provider: "tcbs",
    data_as_of: "2026-12-10",
    available_period_types: ["annual", "quarter"],
    line_items: SAMPLE_SPECS,
    periods: [
      {
        period: "2024-12-31",
        label: "2024",
        values: { revenue: 62_849 },
        yoy: { revenue: 19.4 },
        qoq: {},
      },
      {
        period: "2025-12-31",
        label: "2025",
        values: { revenue: 70_100 },
        yoy: { revenue: 11.5 },
        qoq: {},
      },
    ],
  };

  assert.deepEqual(extractStatementChartSeries(payload, "revenue"), [
    { period: "2024-12-31", label: "2024", value: 62_849, yoy: 19.4, qoq: null },
    { period: "2025-12-31", label: "2025", value: 70_100, yoy: 11.5, qoq: null },
  ]);

  assert.equal(
    statementsViewState({ loading: true, error: null, data: null }),
    "loading",
  );
  assert.equal(
    statementsViewState({ loading: false, error: { status: 404 }, data: null }),
    "no_statements",
  );
  assert.equal(
    statementsViewState({ loading: false, error: { status: 503 }, data: null }),
    "unavailable",
  );
  assert.equal(
    statementsViewState({
      loading: false,
      error: null,
      data: { ...payload, periods: [] },
    }),
    "empty",
  );
  assert.equal(
    statementsViewState({ loading: false, error: null, data: payload }),
    "ready",
  );
});
