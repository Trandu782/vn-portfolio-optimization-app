/**
 * Pure helpers for Financial Statements (Annual & Quarterly) under Sector -> Fundamentals.
 * Zero React/DOM dependencies so unit tests run directly under `node --test`.
 */

import type {
  FinancialStatementsResponse,
  StatementLineItemSpec,
  StatementPeriodType,
  StatementType,
} from "./api";

export const STATEMENT_TAB_OPTIONS: ReadonlyArray<{
  id: StatementType;
  label: string;
}> = [
  { id: "income_statement", label: "Income statement" },
  { id: "balance_sheet", label: "Balance sheet" },
  { id: "cash_flow", label: "Cash flow" },
];

export const STATEMENT_LIMIT_OPTIONS: Record<
  StatementPeriodType,
  readonly number[]
> = {
  annual: [5, 8, 12],
  quarter: [4, 8, 12],
};

export const DEFAULT_STATEMENT_LIMIT: Record<StatementPeriodType, number> = {
  annual: 5,
  quarter: 8,
};

/** Format a Billion-VND statement value with thousands separators (or em-dash for null). */
export function formatBillionVnd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "\u2014";
  }
  if (Math.abs(value) >= 100) {
    return Math.round(value).toLocaleString("en-US");
  }
  return value.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

/** Format a 0-100 growth percentage sub-value (e.g. `+11.6% YoY`). */
export function formatGrowthSubvalue(
  value: number | null | undefined,
  kind: "YoY" | "QoQ",
): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return null;
  }
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}% ${kind}`;
}

/** Group statement line items into ordered contiguous section blocks. */
export function groupLineItemsBySection(
  lineItems: readonly StatementLineItemSpec[],
): Array<{ section: string; items: StatementLineItemSpec[] }> {
  const sorted = [...lineItems].sort((a, b) => a.order - b.order);
  const groups: Array<{ section: string; items: StatementLineItemSpec[] }> = [];
  for (const item of sorted) {
    const last = groups[groups.length - 1];
    if (last && last.section === item.section) {
      last.items.push(item);
    } else {
      groups.push({ section: item.section, items: [item] });
    }
  }
  return groups;
}

/** Pick the headline line-item key to plot by default for a statement type. */
export function defaultChartItemKey(
  statementType: StatementType,
  lineItems: readonly StatementLineItemSpec[],
): string | null {
  if (lineItems.length === 0) return null;
  const preferred: Record<StatementType, readonly string[]> = {
    income_statement: ["revenue", "totalOperationIncome", "shareHolderIncome"],
    balance_sheet: ["totalAsset", "totalEquity"],
    cash_flow: ["fromSale", "freeCashFlow"],
  };
  for (const candidate of preferred[statementType]) {
    if (lineItems.some((item) => item.key === candidate)) {
      return candidate;
    }
  }
  return lineItems[0]?.key ?? null;
}

export interface StatementChartPoint {
  period: string;
  label: string;
  value: number | null;
  yoy: number | null;
  qoq: number | null;
}

/** Extract ordered (oldest -> newest) bar-chart points for one line-item key. */
export function extractStatementChartSeries(
  response: FinancialStatementsResponse | null | undefined,
  itemKey: string | null | undefined,
): StatementChartPoint[] {
  if (!response || !itemKey) return [];
  const periods = response.periods ?? [];
  return periods.map((col) => ({
    period: col.period,
    label: col.label,
    value: col.values?.[itemKey] ?? null,
    yoy: col.yoy?.[itemKey] ?? null,
    qoq: col.qoq?.[itemKey] ?? null,
  }));
}

export type StatementsViewState =
  | "loading"
  | "no_statements"
  | "unavailable"
  | "error"
  | "empty"
  | "ready";

function statusOf(error: unknown): number | null {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = (error as { status?: unknown }).status;
    return typeof status === "number" ? status : null;
  }
  return null;
}

/** Classify the current statements query state for thin React rendering. */
export function statementsViewState({
  loading,
  error,
  data,
}: {
  loading: boolean;
  error: unknown;
  data: FinancialStatementsResponse | null;
}): StatementsViewState {
  if (loading && !data) {
    return "loading";
  }
  if (error) {
    const status = statusOf(error);
    if (status === 404) return "no_statements";
    if (status === 503) return "unavailable";
    return "error";
  }
  if (!data || (data.periods ?? []).length === 0) {
    return "empty";
  }
  return "ready";
}
