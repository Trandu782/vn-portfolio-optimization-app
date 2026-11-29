/**
 * Pure payload & chart-data helpers for out-of-sample backtesting (Node-testable).
 */

import type { StressTestTargetRow } from "../app-store.ts";
import type { components } from "../schema";

import type {
  BacktestResponse,
  BacktestSeriesResponse,
  BootstrapResponse,
  CostMode,
} from "./glossary";

type Schemas = components["schemas"];

export type PrecomputedReturnsPayload = Schemas["PrecomputedReturnsPayload"];

export interface UniverseReturnsMatrix {
  dates: string[];
  columns: string[];
  data: Array<Array<number | null>>;
}

export function buildPrecomputedReturns(
  matrix: UniverseReturnsMatrix | null | undefined,
  targetSymbols: string[],
): PrecomputedReturnsPayload | null {
  if (!matrix || matrix.dates.length < 2 || matrix.columns.length === 0) {
    return null;
  }
  const colIndex = new Map<string, number>();
  matrix.columns.forEach((col, idx) => colIndex.set(col.toUpperCase(), idx));

  const indices: number[] = [];
  const columns: string[] = [];
  for (const sym of targetSymbols) {
    const code = sym.toUpperCase();
    const idx = colIndex.get(code);
    if (idx === undefined) return null;
    indices.push(idx);
    columns.push(code);
  }

  const data = matrix.data.map((row) => indices.map((idx) => row[idx] ?? null));
  return {
    dates: matrix.dates,
    columns,
    data,
  };
}

export interface ChartRow {
  date: string;
  [seriesId: string]: string | number;
}

export function buildEquityChartData(
  result: BacktestResponse,
  costMode: CostMode,
): ChartRow[] {
  const allSeries = [...result.strategies, ...result.baselines];
  return result.dates.map((date, idx) => {
    const row: ChartRow = { date };
    for (const s of allSeries) {
      const arr = costMode === "net" ? s.net_growth : s.gross_growth;
      row[s.id] = arr[idx] ?? 100;
    }
    return row;
  });
}

export function buildDrawdownChartData(
  result: BacktestResponse,
  costMode: CostMode,
): ChartRow[] {
  const allSeries = [...result.strategies, ...result.baselines];
  return result.dates.map((date, idx) => {
    const row: ChartRow = { date };
    for (const s of allSeries) {
      const arr = costMode === "net" ? s.net_drawdown : s.gross_drawdown;
      row[s.id] = arr[idx] ?? 0;
    }
    return row;
  });
}

export interface BootstrapChartRow {
  day: number;
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
  bandOuterBase: number;
  bandOuterHeight: number;
  bandInnerBase: number;
  bandInnerHeight: number;
  equalWeightP50: number;
}

export function buildBootstrapChartData(result: BootstrapResponse): BootstrapChartRow[] {
  const b = result.growth_bands;
  return b.days.map((day, idx) => {
    const p5 = b.p5[idx] ?? 100;
    const p25 = b.p25[idx] ?? 100;
    const p50 = b.p50[idx] ?? 100;
    const p75 = b.p75[idx] ?? 100;
    const p95 = b.p95[idx] ?? 100;
    return {
      day,
      p5,
      p25,
      p50,
      p75,
      p95,
      bandOuterBase: p5,
      bandOuterHeight: Math.max(0, p95 - p5),
      bandInnerBase: p25,
      bandInnerHeight: Math.max(0, p75 - p25),
      equalWeightP50: b.equal_weight_p50[idx] ?? 100,
    };
  });
}

export interface PortfolioWeightColumn {
  id: string;
  label: string;
  weights: Record<string, number>;
}

export interface PortfolioWeightRow {
  symbol: string;
  sector: string;
  weights: Record<string, number>;
}

export function buildPortfolioWeightRows(
  columns: ReadonlyArray<PortfolioWeightColumn>,
  sortByColumnId: string,
  sectors: Record<string, string> | null | undefined,
  hideZero: boolean,
): {
  rows: PortfolioWeightRow[];
  activeCount: number;
  hiddenZeroCount: number;
} {
  const symbolSet = new Set<string>();
  for (const col of columns) {
    for (const sym of Object.keys(col.weights)) {
      symbolSet.add(sym);
    }
  }

  const allRows: PortfolioWeightRow[] = Array.from(symbolSet).map((symbol) => {
    const weights: Record<string, number> = {};
    for (const col of columns) {
      weights[col.id] = col.weights[symbol] ?? 0;
    }
    return {
      symbol,
      sector: sectors?.[symbol] ?? "Unknown",
      weights,
    };
  });

  allRows.sort((a, b) => {
    const wa = a.weights[sortByColumnId] ?? 0;
    const wb = b.weights[sortByColumnId] ?? 0;
    if (Math.abs(wb - wa) > 1e-9) return wb - wa;
    return a.symbol.localeCompare(b.symbol);
  });

  const isActive = (row: PortfolioWeightRow) =>
    columns.some((col) => (row.weights[col.id] ?? 0) >= 1e-6);

  const activeRows = allRows.filter(isActive);
  const activeCount = activeRows.length;
  const hiddenZeroCount = allRows.length - activeCount;

  return {
    rows: hideZero ? activeRows : allRows,
    activeCount,
    hiddenZeroCount,
  };
}

export interface SectorAllocationRow {
  sector: string;
  weight: number;
}

export function buildSectorAllocationRows(
  weights: Record<string, number>,
  sectors: Record<string, string> | null | undefined,
): SectorAllocationRow[] {
  const totals = new Map<string, number>();
  for (const [symbol, w] of Object.entries(weights)) {
    if (w < 1e-6) continue;
    const sector = sectors?.[symbol] ?? "Unknown";
    totals.set(sector, (totals.get(sector) ?? 0) + w);
  }
  return Array.from(totals.entries())
    .map(([sector, weight]) => ({ sector, weight }))
    .sort((a, b) => b.weight - a.weight || a.sector.localeCompare(b.sector));
}

export interface WeightTimelineResult {
  keys: string[];
  rows: Array<{ date: string; [key: string]: string | number }>;
}

export function buildWeightTimelineData(
  series: BacktestSeriesResponse | undefined,
  maxTopSymbols = 7,
): WeightTimelineResult {
  const snapshots = series?.weight_snapshots ?? [];
  if (snapshots.length === 0) {
    return { keys: [], rows: [] };
  }

  const totals = new Map<string, number>();
  for (const snap of snapshots) {
    for (const [sym, w] of Object.entries(snap.weights)) {
      if (w >= 1e-6) {
        totals.set(sym, (totals.get(sym) ?? 0) + w);
      }
    }
  }

  const ranked = Array.from(totals.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([sym]) => sym);

  const topKeys = ranked.slice(0, maxTopSymbols);
  const topSet = new Set(topKeys);
  const hasOther = ranked.length > maxTopSymbols;
  const keys = hasOther ? [...topKeys, "Other"] : topKeys;

  const rows = snapshots.map((snap) => {
    const row: { date: string; [key: string]: string | number } = { date: snap.date };
    for (const k of topKeys) {
      row[k] = Number(((snap.weights[k] ?? 0) * 100).toFixed(2));
    }
    if (hasOther) {
      let other = 0;
      for (const [sym, w] of Object.entries(snap.weights)) {
        if (!topSet.has(sym) && w >= 1e-6) {
          other += w;
        }
      }
      row.Other = Number((other * 100).toFixed(2));
    }
    return row;
  });

  return { keys, rows };
}

export interface NumericBoundSpec {
  min: number;
  max: number;
  defaultValue: number;
}

export const BACKTEST_NUMERIC_BOUNDS = {
  lookbackDays: { min: 60, max: 756, defaultValue: 252 },
  numPaths: { min: 100, max: 5000, defaultValue: 1000 },
  expectedBlockLength: { min: 2, max: 126, defaultValue: 20 },
  horizonDays: { min: 20, max: 1260, defaultValue: 252 },
} as const satisfies Record<string, NumericBoundSpec>;

export function clampBoundedInt(value: number, spec: NumericBoundSpec): number {
  if (!Number.isFinite(value)) {
    return spec.defaultValue;
  }
  return Math.min(spec.max, Math.max(spec.min, Math.round(value)));
}

export function resolveBoundedInt(raw: string, spec: NumericBoundSpec): number {
  if (raw.trim() === "") {
    return spec.defaultValue;
  }
  return clampBoundedInt(Number(raw), spec);
}

export const CUSTOM_WEIGHT_SUM_TOLERANCE = 0.5;

export function sumWeightPercents(rows: ReadonlyArray<Pick<StressTestTargetRow, "weight_percent">>): number {
  let total = 0;
  for (const row of rows) {
    if (Number.isFinite(row.weight_percent) && row.weight_percent > 0) {
      total += row.weight_percent;
    }
  }
  return total;
}

export interface CustomWeightValidation {
  valid: boolean;
  sumPercent: number;
  activeSymbols: string[];
  normalizedTargetWeights: Record<string, number>;
  error: string | null;
}

export function validateCustomWeightRows(
  rows: ReadonlyArray<StressTestTargetRow>,
  maxStocks = 30,
): CustomWeightValidation {
  let sumPercent = 0;
  for (const row of rows) {
    if (!Number.isFinite(row.weight_percent) || row.weight_percent < 0) {
      return {
        valid: false,
        sumPercent: 0,
        activeSymbols: [],
        normalizedTargetWeights: {},
        error: `Invalid weight for ${row.symbol || "row"}: weights must be 0% or higher.`,
      };
    }
    sumPercent += row.weight_percent;
  }

  const activeRows = rows.filter((r) => r.weight_percent > 0);
  const activeSymbols = activeRows.map((r) => r.symbol.trim().toUpperCase()).filter(Boolean);

  if (activeSymbols.length === 0) {
    return {
      valid: false,
      sumPercent,
      activeSymbols: [],
      normalizedTargetWeights: {},
      error: "Add at least one ticker with weight above 0%.",
    };
  }

  if (activeSymbols.length > maxStocks) {
    return {
      valid: false,
      sumPercent,
      activeSymbols,
      normalizedTargetWeights: {},
      error: `Too many active tickers (${activeSymbols.length}); maximum allowed is ${maxStocks}.`,
    };
  }

  if (Math.abs(sumPercent - 100) > CUSTOM_WEIGHT_SUM_TOLERANCE) {
    return {
      valid: false,
      sumPercent,
      activeSymbols,
      normalizedTargetWeights: {},
      error: `Weights sum to ${sumPercent.toFixed(1)}% (must be between ${(100 - CUSTOM_WEIGHT_SUM_TOLERANCE).toFixed(1)}% and ${(100 + CUSTOM_WEIGHT_SUM_TOLERANCE).toFixed(1)}%).`,
    };
  }

  const normalizedTargetWeights: Record<string, number> = {};
  for (const row of activeRows) {
    const sym = row.symbol.trim().toUpperCase();
    normalizedTargetWeights[sym] = (normalizedTargetWeights[sym] ?? 0) + row.weight_percent / sumPercent;
  }

  return {
    valid: true,
    sumPercent,
    activeSymbols,
    normalizedTargetWeights,
    error: null,
  };
}

export function normalizeWeightRowsTo100(
  rows: ReadonlyArray<StressTestTargetRow>,
): StressTestTargetRow[] {
  const total = sumWeightPercents(rows);
  if (total <= 0) {
    return rows.map((r) => ({ ...r }));
  }

  let largestIdx = -1;
  let largestVal = -1;
  const scaled = rows.map((row, idx) => {
    const pct = row.weight_percent > 0 ? Math.round((row.weight_percent / total) * 10000) / 100 : 0;
    if (pct > largestVal) {
      largestVal = pct;
      largestIdx = idx;
    }
    return { ...row, weight_percent: pct };
  });

  if (largestIdx >= 0) {
    const roundedSum = scaled.reduce((acc, r) => acc + r.weight_percent, 0);
    const diff = Math.round((100 - roundedSum) * 100) / 100;
    if (diff !== 0) {
      scaled[largestIdx] = {
        ...scaled[largestIdx],
        weight_percent: Math.max(0, Math.round((scaled[largestIdx].weight_percent + diff) * 100) / 100),
      };
    }
  }

  return scaled;
}

export function equalSplitWeightRows(symbols: ReadonlyArray<string>): StressTestTargetRow[] {
  const clean = symbols.map((s) => s.trim().toUpperCase()).filter(Boolean);
  const n = clean.length;
  if (n === 0) return [];
  const base = Math.floor((10000 / n)) / 100;
  const rows = clean.map((symbol) => ({ symbol, weight_percent: base }));
  const currentSum = rows.reduce((acc, r) => acc + r.weight_percent, 0);
  const residue = Math.round((100 - currentSum) * 100) / 100;
  if (residue !== 0) {
    rows[0] = {
      ...rows[0],
      weight_percent: Math.round((rows[0].weight_percent + residue) * 100) / 100,
    };
  }
  return rows;
}

export function rowsFromWeightsMap(weights: Record<string, number>): StressTestTargetRow[] {
  const entries = Object.entries(weights)
    .filter(([, w]) => Number.isFinite(w) && w > 1e-6)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return entries.map(([symbol, w]) => ({
    symbol: symbol.trim().toUpperCase(),
    weight_percent: Math.round(w * 10000) / 100,
  }));
}
