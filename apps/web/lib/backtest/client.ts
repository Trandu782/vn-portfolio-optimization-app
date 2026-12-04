/**
 * Typed API client and pure chart/payload helpers for /api/v1/backtest.
 */

import type { components } from "../schema";
import { dbBackendFetchInit, dbBackendHeaders } from "../db-backend";
import { getActiveSettings } from "../user-settings";

import type {
  BacktestResponse,
  BootstrapResponse,
  CostMode,
} from "./glossary";

export {
  buildBootstrapChartData,
  buildDrawdownChartData,
  buildEquityChartData,
  buildPrecomputedReturns,
  type BootstrapChartRow,
  type ChartRow,
  type PrecomputedReturnsPayload,
  type UniverseReturnsMatrix,
} from "./helpers";

type Schemas = components["schemas"];

export type BacktestOptionsResponse = Schemas["BacktestOptionsResponse"];
export type BacktestRequest = Schemas["BacktestRequest"];
export type BacktestApiResponse = BacktestResponse | BootstrapResponse;

export async function fetchBacktestOptions(): Promise<BacktestOptionsResponse> {
  const res = await fetch("/api/v1/backtest/options", {
    ...dbBackendFetchInit(),
    headers: { "Content-Type": "application/json", ...dbBackendHeaders() },
  });
  if (!res.ok) {
    throw new Error(`Failed to load backtest options (${res.status})`);
  }
  return (await res.json()) as BacktestOptionsResponse;
}

export async function runBacktest(body: BacktestRequest): Promise<BacktestApiResponse> {
  const settings = getActiveSettings();
  const payload: BacktestRequest = settings
    ? {
        ...body,
        settings: {
          brokerage_fee_rate: settings.brokerageFeeRate,
          risk_free_rate: settings.riskFreeRate,
        },
      }
    : body;

  const res = await fetch("/api/v1/backtest", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...dbBackendHeaders() },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    let message = `Backtest request failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { detail?: unknown };
      if (typeof errBody.detail === "string") {
        message = errBody.detail;
      } else if (Array.isArray(errBody.detail) && errBody.detail.length > 0) {
        const first = errBody.detail[0] as { msg?: string };
        if (first?.msg) message = first.msg;
      }
    } catch {
      // ignore non-JSON error bodies
    }
    throw new Error(message);
  }
  return (await res.json()) as BacktestApiResponse;
}
