"use client";

import { useMemo } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { TooltipBox } from "@/components/charts/TooltipBox";
import { InfoTip } from "@/components/InfoTip";
import { Card } from "@/components/ui/Card";
import { buildBootstrapChartData } from "@/lib/backtest/client";
import type { BootstrapResponse } from "@/lib/backtest/glossary";
import {
  AXIS_TEXT,
  AXIS_TICK,
  CHART_COLORS,
  GRID_STROKE,
  formatLevel,
} from "@/lib/chart-theme";

function pct(val: number): string {
  return `${(val * 100).toFixed(1)}%`;
}

export function BootstrapFanChart({ result }: { result: BootstrapResponse }) {
  const data = useMemo(() => buildBootstrapChartData(result), [result]);

  if (data.length === 0) return null;

  const primaryColor = CHART_COLORS.selected;
  const winPct = (result.win_rate_vs_equal_weight * 100).toFixed(0);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="space-y-1">
          <p className="flex items-center text-xs text-fg-secondary">
            Median OOS Sharpe
            <InfoTip text="50th percentile Sharpe ratio across all simulated paths (5th–95th range below)." />
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums text-fg">
            {result.sharpe.p50.toFixed(2)}
          </p>
          <p className="font-mono text-xs tabular-nums text-fg-muted">
            5th–95th: {result.sharpe.p5.toFixed(2)} to {result.sharpe.p95.toFixed(2)}
          </p>
        </Card>

        <Card className="space-y-1">
          <p className="flex items-center text-xs text-fg-secondary">
            Median Annual Return
            <InfoTip text="50th percentile annualized return (CAGR) across simulated paths." />
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums text-fg">
            {pct(result.cagr.p50)}
          </p>
          <p className="font-mono text-xs tabular-nums text-fg-muted">
            5th–95th: {pct(result.cagr.p5)} to {pct(result.cagr.p95)}
          </p>
        </Card>

        <Card className="space-y-1">
          <p className="flex items-center text-xs text-fg-secondary">
            5th-Pct Worst Drawdown
            <InfoTip text="95th percentile (worst 5% tail) peak-to-trough drop across simulated paths." />
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums text-negative">
            -{pct(result.max_drawdown.p95)}
          </p>
          <p className="font-mono text-xs tabular-nums text-fg-muted">
            Median drop: -{pct(result.max_drawdown.p50)}
          </p>
        </Card>

        <Card className="space-y-1">
          <p className="flex items-center text-xs text-fg-secondary">
            Win Rate vs 1/N
            <InfoTip text="Fraction of simulated paths where your selected portfolio beat Equal Weight (1/N) on Sharpe ratio." />
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums text-fg">
            {winPct}%
          </p>
          <p className="text-xs text-fg-muted">
            {result.num_paths.toLocaleString()} paired paths
          </p>
        </Card>
      </div>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium text-fg">
            Simulated Growth of 100 ({result.horizon_days} trading days)
          </h3>
          <div className="flex flex-wrap items-center gap-3 text-xs text-fg-secondary">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm opacity-25"
                style={{ backgroundColor: primaryColor }}
              />
              5th–95th / 25th–75th bands
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-0.5 w-3"
                style={{ backgroundColor: primaryColor }}
              />
              {result.portfolio_label || "Selected"} Median (p50)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3 border-b border-dashed border-fg-muted" />
              Equal Weight 1/N Median
            </span>
          </div>
        </div>

        <div className="h-[290px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
              <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="day"
                tick={AXIS_TICK}
                stroke={AXIS_TEXT}
                tickFormatter={(d: number) => `D${d}`}
                minTickGap={30}
              />
              <YAxis
                tickFormatter={(v: number) => formatLevel(v)}
                tick={AXIS_TICK}
                stroke={AXIS_TEXT}
                width={52}
                domain={["auto", "auto"]}
              />
              <ReferenceLine y={100} stroke={GRID_STROKE} strokeDasharray="4 4" />
              <Tooltip
                content={({ active, label, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const row = payload[0]?.payload as
                    | {
                        p5: number;
                        p25: number;
                        p50: number;
                        p75: number;
                        p95: number;
                        equalWeightP50: number;
                      }
                    | undefined;
                  if (!row) return null;
                  return (
                    <TooltipBox>
                      <p className="font-mono font-medium text-fg">Day {String(label)}</p>
                      <ul className="mt-1.5 space-y-1 font-mono text-xs tabular-nums">
                        <li className="flex justify-between gap-4">
                          <span className="text-fg-secondary">95th (Best):</span>
                          <span className="text-fg">{formatLevel(row.p95)}</span>
                        </li>
                        <li className="flex justify-between gap-4">
                          <span className="text-fg-secondary">75th:</span>
                          <span className="text-fg">{formatLevel(row.p75)}</span>
                        </li>
                        <li className="flex justify-between gap-4 font-semibold">
                          <span className="text-fg">Median (50th):</span>
                          <span className="text-fg">{formatLevel(row.p50)}</span>
                        </li>
                        <li className="flex justify-between gap-4">
                          <span className="text-fg-secondary">25th:</span>
                          <span className="text-fg">{formatLevel(row.p25)}</span>
                        </li>
                        <li className="flex justify-between gap-4">
                          <span className="text-fg-secondary">5th (Worst):</span>
                          <span className="text-fg">{formatLevel(row.p5)}</span>
                        </li>
                        <li className="flex justify-between gap-4 border-t border-hairline pt-1">
                          <span className="text-fg-muted">1/N Median:</span>
                          <span className="text-fg-secondary">
                            {formatLevel(row.equalWeightP50)}
                          </span>
                        </li>
                      </ul>
                    </TooltipBox>
                  );
                }}
              />
              {/* 5th-95th outer band */}
              <Area
                type="monotone"
                dataKey="bandOuterBase"
                stackId="outer"
                stroke="none"
                fill="transparent"
                isAnimationActive={false}
              />
              <Area
                type="monotone"
                dataKey="bandOuterHeight"
                stackId="outer"
                stroke="none"
                fill={primaryColor}
                fillOpacity={0.14}
                isAnimationActive={false}
              />
              {/* 25th-75th inner band */}
              <Area
                type="monotone"
                dataKey="bandInnerBase"
                stackId="inner"
                stroke="none"
                fill="transparent"
                isAnimationActive={false}
              />
              <Area
                type="monotone"
                dataKey="bandInnerHeight"
                stackId="inner"
                stroke="none"
                fill={primaryColor}
                fillOpacity={0.24}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="p50"
                stroke={primaryColor}
                strokeWidth={2.25}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="equalWeightP50"
                stroke="#71717a"
                strokeWidth={1.5}
                strokeDasharray="4 4"
                dot={false}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </div>
  );
}
