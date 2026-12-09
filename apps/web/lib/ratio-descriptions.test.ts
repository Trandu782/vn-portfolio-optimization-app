import assert from "node:assert/strict";
import { test } from "node:test";

import { getRatioDescription, RATIO_DESCRIPTIONS } from "./ratio-descriptions.ts";

const ALL_51_RATIO_KEYS = [
  // Valuation (6)
  "pe",
  "pb",
  "evToEbitda",
  "dividendYield",
  "eps",
  "bvps",
  // Profitability (12)
  "grossProfitMargin",
  "operatingProfitMargin",
  "netProfitMargin",
  "roe",
  "roa",
  "roic",
  "postTaxOnPreTax",
  "preTaxOnEbit",
  "nim",
  "netProfitToToi",
  "preProvisionToToi",
  "nonInterestToToi",
  // Growth (4)
  "epsGrowth",
  "bvpsGrowth",
  "ebitdaPerShareGrowth",
  "loanGrowth",
  // Solvency (8)
  "debtEquity",
  "debtAsset",
  "debtToEbitda",
  "payableToEquity",
  "shortOnLongDebt",
  "interestCoverage",
  "equityToAsset",
  "assetToEquity",
  // Liquidity (9)
  "currentRatio",
  "quickRatio",
  "cashToEquity",
  "cashToMarketCap",
  "ldr",
  "lar",
  "loanToEarningAsset",
  "depositToEarningAsset",
  "liquidityToLiability",
  // Efficiency (8)
  "assetTurnover",
  "revenueToWorkingCapital",
  "daysReceivable",
  "daysInventory",
  "daysPayable",
  "cashConversionCycle",
  "capexToFixedAsset",
  "cir",
  // Asset quality (4)
  "npl",
  "provisionCoverage",
  "badDebtToAsset",
  "writeoffRate",
] as const;

test("RATIO_DESCRIPTIONS covers all 51 ratio keys with non-empty plain-English copy", () => {
  assert.equal(ALL_51_RATIO_KEYS.length, 51);
  assert.equal(Object.keys(RATIO_DESCRIPTIONS).length, 51);

  for (const key of ALL_51_RATIO_KEYS) {
    const entry = getRatioDescription(key);
    assert.ok(entry !== null, `Missing description for ${key}`);
    assert.ok(entry.summary.trim().length > 20, `Empty summary for ${key}`);
    assert.ok(entry.howToRead.trim().length > 15, `Empty howToRead for ${key}`);
  }
});

test("getRatioDescription returns null for unknown keys", () => {
  assert.equal(getRatioDescription("unknown"), null);
  assert.equal(getRatioDescription(""), null);
});
