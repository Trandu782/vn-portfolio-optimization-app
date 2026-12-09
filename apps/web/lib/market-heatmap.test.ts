import assert from "node:assert/strict";
import { test } from "node:test";

import type { HeatmapTickerItem } from "./api";
import {
  buildSectorHeatmapLayout,
  computeTooltipPosition,
  heatmapTileColor,
  squarify,
} from "./market-heatmap.ts";

function rectsOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
  eps = 1e-6,
): boolean {
  const xOverlap = a.x < b.x + b.w - eps && a.x + a.w > b.x + eps;
  const yOverlap = a.y < b.y + b.h - eps && a.y + a.h > b.y + eps;
  return xOverlap && yOverlap;
}

test("squarify conserves total area and produces non-overlapping rects inside bounds", () => {
  const rect = { x: 0, y: 0, w: 800, h: 460 };
  const items = [500, 300, 180, 120, 90, 45, 30, 15].map((value, idx) => ({
    value,
    data: `T${idx}`,
  }));
  const laid = squarify(items, rect);
  assert.equal(laid.length, items.length);

  const areaSum = laid.reduce((acc, item) => acc + item.w * item.h, 0);
  assert.ok(Math.abs(areaSum - rect.w * rect.h) < 1e-4);

  for (let i = 0; i < laid.length; i += 1) {
    const a = laid[i];
    assert.ok(a.x >= rect.x - 1e-6 && a.y >= rect.y - 1e-6);
    assert.ok(a.x + a.w <= rect.x + rect.w + 1e-6);
    assert.ok(a.y + a.h <= rect.y + rect.h + 1e-6);
    for (let j = i + 1; j < laid.length; j += 1) {
      assert.equal(rectsOverlap(a, laid[j]), false);
    }
  }
});

test("buildSectorHeatmapLayout groups by sector and computes cap-weighted sector change", () => {
  const items: HeatmapTickerItem[] = [
    { ticker: "VCB", exchange: "HOSE", sector: "Banks", market_cap: 500, change_percent: 2.0 },
    { ticker: "BID", exchange: "HOSE", sector: "Banks", market_cap: 300, change_percent: 0.0 },
    { ticker: "FPT", exchange: "HOSE", sector: "Technology", market_cap: 200, change_percent: -1.5 },
  ];
  const groups = buildSectorHeatmapLayout(items, 1000, 460, 20);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].sector, "Banks");
  assert.equal(groups[0].totalMarketCap, 800);
  assert.ok(Math.abs((groups[0].sectorChangePercent ?? 0) - 1.25) < 1e-9);
  assert.equal(groups[0].tiles.length, 2);
  assert.equal(groups[1].sector, "Technology");
  assert.equal(groups[1].tiles.length, 1);

  // Tiles stay inside their sector's inner rectangle below the header.
  for (const group of groups) {
    for (const tile of group.tiles) {
      assert.ok(tile.y >= group.rect.y + group.headerHeight - 1e-6);
      assert.ok(tile.x + tile.w <= group.rect.x + group.rect.w + 1e-6);
    }
  }
});

test("heatmapTileColor applies VN ceiling/floor/ref convention on 1D and smooth scale on multi-day", () => {
  assert.equal(heatmapTileColor(null, "1D").bg, "#3f3f46");
  assert.equal(heatmapTileColor(6.9, "1D").bg, "#9333ea");
  assert.equal(heatmapTileColor(3.5, "1D").bg, "#15803d");
  assert.equal(heatmapTileColor(1.5, "1D").bg, "#16a34a");
  assert.equal(heatmapTileColor(0.5, "1D").bg, "#22c55e");
  assert.equal(heatmapTileColor(0.0, "1D").bg, "#ca8a04");
  assert.equal(heatmapTileColor(-0.5, "1D").bg, "#ef4444");
  assert.equal(heatmapTileColor(-2.0, "1D").bg, "#dc2626");
  assert.equal(heatmapTileColor(-4.0, "1D").bg, "#b91c1c");
  assert.equal(heatmapTileColor(-6.9, "1D").bg, "#0891b2");

  // Multi-day never uses ceiling purple or floor cyan.
  assert.notEqual(heatmapTileColor(7.0, "1W").bg, "#9333ea");
  assert.notEqual(heatmapTileColor(-7.0, "1W").bg, "#0891b2");
  assert.equal(heatmapTileColor(0.1, "1M").bg, "#ca8a04");
  assert.match(heatmapTileColor(10, "YTD").bg, /^rgb\(/);
  assert.match(heatmapTileColor(-10, "CUSTOM").bg, /^rgb\(/);
});

test("computeTooltipPosition defaults bottom-right and flips cleanly near right and bottom edges", () => {
  const base = {
    containerWidth: 800,
    containerHeight: 460,
    tooltipWidth: 208,
    tooltipHeight: 124,
  };

  assert.deepEqual(computeTooltipPosition({ ...base, x: 100, y: 100 }), {
    left: 114,
    top: 114,
  });

  // Near right edge: flips left of cursor instead of overlapping cursor.
  assert.deepEqual(computeTooltipPosition({ ...base, x: 750, y: 100 }), {
    left: 750 - 208 - 14,
    top: 114,
  });

  // Near bottom edge: flips above cursor instead of overlapping cursor.
  assert.deepEqual(computeTooltipPosition({ ...base, x: 100, y: 420 }), {
    left: 114,
    top: 420 - 124 - 14,
  });

  // Near bottom-right corner: flips both left and above.
  assert.deepEqual(computeTooltipPosition({ ...base, x: 750, y: 420 }), {
    left: 750 - 208 - 14,
    top: 420 - 124 - 14,
  });

  // Clamps cleanly if flipping would cross the left/top edge on a narrow container.
  assert.deepEqual(
    computeTooltipPosition({
      x: 150,
      y: 90,
      containerWidth: 260,
      containerHeight: 160,
      tooltipWidth: 208,
      tooltipHeight: 124,
    }),
    { left: 8, top: 8 },
  );
});
