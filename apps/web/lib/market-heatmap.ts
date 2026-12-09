/**
 * Pure squarified treemap layout and Vietnam market heatmap color scale.
 * Zero DOM dependencies so it runs directly under the Node test runner.
 */

import type { HeatmapTickerItem, HeatmapTimeframe } from "./api";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutRect<T> extends Rect {
  value: number;
  data: T;
}

export interface SectorHeatmapGroup {
  sector: string;
  totalMarketCap: number;
  sectorChangePercent: number | null;
  rect: Rect;
  headerHeight: number;
  tiles: Array<LayoutRect<HeatmapTickerItem>>;
}

interface AreaNode<T> {
  value: number;
  area: number;
  data: T;
}

function worstAspectRatio(rowAreas: readonly number[], shortSide: number): number {
  if (rowAreas.length === 0 || shortSide <= 0) return Number.POSITIVE_INFINITY;
  let sum = 0;
  let minArea = Number.POSITIVE_INFINITY;
  let maxArea = 0;
  for (const area of rowAreas) {
    sum += area;
    if (area < minArea) minArea = area;
    if (area > maxArea) maxArea = area;
  }
  if (sum <= 0 || minArea <= 0) return Number.POSITIVE_INFINITY;
  const w2 = shortSide * shortSide;
  const s2 = sum * sum;
  return Math.max((w2 * maxArea) / s2, s2 / (w2 * minArea));
}

function layoutRow<T>(
  row: readonly AreaNode<T>[],
  rem: Rect,
  out: Array<LayoutRect<T>>,
): Rect {
  const rowSum = row.reduce((acc, node) => acc + node.area, 0);
  if (rowSum <= 0 || rem.w <= 0 || rem.h <= 0) return rem;

  if (rem.w >= rem.h) {
    const stripW = Math.min(rem.w, rowSum / rem.h);
    let cursorY = rem.y;
    for (let i = 0; i < row.length; i += 1) {
      const node = row[i];
      const isLast = i === row.length - 1;
      const tileH = isLast
        ? Math.max(0, rem.y + rem.h - cursorY)
        : Math.min(rem.y + rem.h - cursorY, stripW > 0 ? node.area / stripW : 0);
      out.push({
        x: rem.x,
        y: cursorY,
        w: stripW,
        h: tileH,
        value: node.value,
        data: node.data,
      });
      cursorY += tileH;
    }
    return {
      x: rem.x + stripW,
      y: rem.y,
      w: Math.max(0, rem.w - stripW),
      h: rem.h,
    };
  }

  const stripH = Math.min(rem.h, rowSum / rem.w);
  let cursorX = rem.x;
  for (let i = 0; i < row.length; i += 1) {
    const node = row[i];
    const isLast = i === row.length - 1;
    const tileW = isLast
      ? Math.max(0, rem.x + rem.w - cursorX)
      : Math.min(rem.x + rem.w - cursorX, stripH > 0 ? node.area / stripH : 0);
    out.push({
      x: cursorX,
      y: rem.y,
      w: tileW,
      h: stripH,
      value: node.value,
      data: node.data,
    });
    cursorX += tileW;
  }
  return {
    x: rem.x,
    y: rem.y + stripH,
    w: rem.w,
    h: Math.max(0, rem.h - stripH),
  };
}

/**
 * Bruls–Huizing–van Wijk squarified treemap layout.
 * Conserves area (`sum(tile.w * tile.h) === rect.w * rect.h`) with no overlap.
 */
export function squarify<T>(
  items: ReadonlyArray<{ value: number; data: T }>,
  rect: Rect,
): Array<LayoutRect<T>> {
  if (rect.w <= 0 || rect.h <= 0) return [];
  const valid = items
    .filter((item) => Number.isFinite(item.value) && item.value > 0)
    .sort((a, b) => b.value - a.value);
  if (valid.length === 0) return [];

  const totalValue = valid.reduce((acc, item) => acc + item.value, 0);
  const totalArea = rect.w * rect.h;
  const nodes: AreaNode<T>[] = valid.map((item) => ({
    value: item.value,
    area: (item.value / totalValue) * totalArea,
    data: item.data,
  }));

  const out: Array<LayoutRect<T>> = [];
  let rem: Rect = { ...rect };
  let row: AreaNode<T>[] = [];
  let rowAreas: number[] = [];

  for (const node of nodes) {
    const shortSide = Math.min(rem.w, rem.h);
    if (shortSide <= 0) break;
    const currentWorst = worstAspectRatio(rowAreas, shortSide);
    const candidateAreas = [...rowAreas, node.area];
    const nextWorst = worstAspectRatio(candidateAreas, shortSide);

    if (row.length === 0 || nextWorst <= currentWorst) {
      row.push(node);
      rowAreas = candidateAreas;
    } else {
      rem = layoutRow(row, rem, out);
      row = [node];
      rowAreas = [node.area];
    }
  }

  if (row.length > 0 && rem.w > 0 && rem.h > 0) {
    layoutRow(row, rem, out);
  }
  return out;
}

/**
 * Build a two-level treemap grouped by ICB sector, with a reserved sector header
 * strip when the sector rectangle is tall enough to fit one.
 */
export function buildSectorHeatmapLayout(
  items: readonly HeatmapTickerItem[],
  width: number,
  height: number,
  headerHeight = 20,
): SectorHeatmapGroup[] {
  if (width <= 0 || height <= 0 || items.length === 0) return [];

  const bySector = new Map<string, HeatmapTickerItem[]>();
  for (const item of items) {
    if (!Number.isFinite(item.market_cap) || item.market_cap <= 0) continue;
    const sectorName = item.sector?.trim() || "Other";
    const list = bySector.get(sectorName) ?? [];
    list.push(item);
    bySector.set(sectorName, list);
  }

  if (bySector.size === 0) return [];

  const sectorBuckets = [...bySector.entries()]
    .map(([sector, tickers]) => {
      let totalMarketCap = 0;
      let weightedChangeSum = 0;
      let weightedCapSum = 0;
      for (const ticker of tickers) {
        totalMarketCap += ticker.market_cap;
        if (
          ticker.change_percent !== null &&
          ticker.change_percent !== undefined &&
          Number.isFinite(ticker.change_percent)
        ) {
          weightedChangeSum += ticker.change_percent * ticker.market_cap;
          weightedCapSum += ticker.market_cap;
        }
      }
      return {
        sector,
        tickers,
        totalMarketCap,
        sectorChangePercent:
          weightedCapSum > 0 ? weightedChangeSum / weightedCapSum : null,
      };
    })
    .sort((a, b) => b.totalMarketCap - a.totalMarketCap || a.sector.localeCompare(b.sector));

  const sectorRects = squarify(
    sectorBuckets.map((bucket) => ({ value: bucket.totalMarketCap, data: bucket })),
    { x: 0, y: 0, w: width, h: height },
  );

  return sectorRects.map((sectorRect) => {
    const bucket = sectorRect.data;
    const showHeader = sectorRect.h > headerHeight + 14;
    const appliedHeader = showHeader ? headerHeight : 0;
    const innerRect: Rect = {
      x: sectorRect.x,
      y: sectorRect.y + appliedHeader,
      w: sectorRect.w,
      h: Math.max(0, sectorRect.h - appliedHeader),
    };
    const tiles = squarify(
      bucket.tickers.map((ticker) => ({ value: ticker.market_cap, data: ticker })),
      innerRect,
    );
    return {
      sector: bucket.sector,
      totalMarketCap: bucket.totalMarketCap,
      sectorChangePercent: bucket.sectorChangePercent,
      rect: {
        x: sectorRect.x,
        y: sectorRect.y,
        w: sectorRect.w,
        h: sectorRect.h,
      },
      headerHeight: appliedHeader,
      tiles,
    };
  });
}

function interpolateRgb(
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  t: number,
): string {
  const clamped = Math.max(0, Math.min(1, t));
  const r = Math.round(from[0] + (to[0] - from[0]) * clamped);
  const g = Math.round(from[1] + (to[1] - from[1]) * clamped);
  const b = Math.round(from[2] + (to[2] - from[2]) * clamped);
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Tile background and text colors matching Vietnam market conventions on 1D
 * (purple ceiling, green up, amber reference, red down, cyan floor) and a
 * smooth red-to-green multi-day scale without ceiling/floor overrides.
 */
export function heatmapTileColor(
  changePercent: number | null | undefined,
  timeframe: HeatmapTimeframe,
): { bg: string; text: string } {
  if (
    changePercent === null ||
    changePercent === undefined ||
    !Number.isFinite(changePercent)
  ) {
    return { bg: "#3f3f46", text: "#e4e4e7" };
  }

  if (timeframe === "1D") {
    if (changePercent >= 6.5) return { bg: "#9333ea", text: "#ffffff" };
    if (changePercent >= 3.0) return { bg: "#15803d", text: "#ffffff" };
    if (changePercent >= 1.0) return { bg: "#16a34a", text: "#ffffff" };
    if (changePercent > 0.05) return { bg: "#22c55e", text: "#052e16" };
    if (changePercent >= -0.05) return { bg: "#ca8a04", text: "#ffffff" };
    if (changePercent > -1.0) return { bg: "#ef4444", text: "#ffffff" };
    if (changePercent > -3.0) return { bg: "#dc2626", text: "#ffffff" };
    if (changePercent > -6.5) return { bg: "#b91c1c", text: "#ffffff" };
    return { bg: "#0891b2", text: "#ffffff" };
  }

  if (Math.abs(changePercent) <= 0.25) {
    return { bg: "#ca8a04", text: "#ffffff" };
  }

  const maxMagnitude = timeframe === "1W" || timeframe === "1M" ? 15 : 25;
  const strength = Math.min(1, (Math.abs(changePercent) - 0.25) / (maxMagnitude - 0.25));

  if (changePercent > 0) {
    return {
      bg: interpolateRgb([22, 163, 74], [20, 83, 45], strength),
      text: "#ffffff",
    };
  }
  return {
    bg: interpolateRgb([239, 68, 68], [127, 29, 29], strength),
    text: "#ffffff",
  };
}

/**
 * Place a floating tooltip near the pointer, defaulting to bottom-right and
 * flipping cleanly left or above when approaching container edges, then
 * clamping inside `[padding, container - tooltip - padding]`.
 */
export function computeTooltipPosition(input: {
  x: number;
  y: number;
  containerWidth: number;
  containerHeight: number;
  tooltipWidth: number;
  tooltipHeight: number;
  offset?: number;
  padding?: number;
}): { left: number; top: number } {
  const offset = input.offset ?? 14;
  const padding = input.padding ?? 8;

  const preferRight = input.x + offset;
  const flippedLeft = input.x - input.tooltipWidth - offset;
  const rawLeft =
    preferRight + input.tooltipWidth > input.containerWidth - padding
      ? flippedLeft
      : preferRight;

  const preferBottom = input.y + offset;
  const flippedTop = input.y - input.tooltipHeight - offset;
  const rawTop =
    preferBottom + input.tooltipHeight > input.containerHeight - padding
      ? flippedTop
      : preferBottom;

  const maxLeft = Math.max(padding, input.containerWidth - input.tooltipWidth - padding);
  const maxTop = Math.max(padding, input.containerHeight - input.tooltipHeight - padding);

  return {
    left: Math.min(Math.max(padding, rawLeft), maxLeft),
    top: Math.min(Math.max(padding, rawTop), maxTop),
  };
}
