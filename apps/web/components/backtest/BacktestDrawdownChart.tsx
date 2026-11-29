"use client";

import { useMemo } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { TooltipBox } from "@/components/charts/TooltipBox";
import { Card } from "@/components/ui/Card";
import { buildDrawdownChartData } from "@/lib/backtest/client";
import type { BacktestResponse, CostMode } from "@/lib/backtest/glossary";
import {
  AXIS_TEXT,
  AXIS_TICK,
  CHART_COLORS,
  GRID_STROKE,
  formatDateTick,
  formatPercent,
} from "@/lib/chart-theme";

const SERIES_COLORS: Record<string, string> = {
  min_variance: CHART_COLORS.minVariance,
  max_sharpe: CHART_COLORS.tangency,
  equal_weight: CHART_COLORS.capitalLine,
  buy_and_hold_equal: CHART_COLORS.equalWeight,
  benchmark: CHART_COLORS.benchmark,
};

export function BacktestDrawdownChart({
  result,
  costMode,
  goalId,
}: {
  result: BacktestResponse;
  costMode: CostMode;
  goalId: string;
}) {
  const data = useMemo(
    () => buildDrawdownChartData(result, costMode),
    [result, costMode],
  );
  const allSeries = useMemo(
    () => [...result.strategies, ...result.baselines],
    [result],
  );

  if (data.length === 0) return null;

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-fg">
          Drawdown from Peak ({costMode === "net" ? "Net" : "Gross"})
        </h3>
        <span className="text-xs text-fg-muted">0% = at peak · lower = deeper drop</span>
      </div>

      <div className="h-[220px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
            <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="date"
              tickFormatter={formatDateTick}
              tick={AXIS_TICK}
              stroke={AXIS_TEXT}
              minTickGap={36}
            />
            <YAxis
              tickFormatter={(v: number) => formatPercent(v)}
              tick={AXIS_TICK}
              stroke={AXIS_TEXT}
              width={52}
              domain={["auto", 0]}
            />
            <ReferenceLine y={0} stroke={GRID_STROKE} />
            <Tooltip
              content={({ active, label, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                return (
                  <TooltipBox>
                    <p className="font-mono font-medium text-fg">{String(label ?? "")}</p>
                    <ul className="mt-1.5 space-y-1">
                      {payload.map((entry) => (
                        <li
                          key={String(entry.dataKey)}
                          className="flex items-center gap-3 text-xs"
                        >
                          <span className="flex items-center gap-1.5 text-fg-secondary">
                            <span
                              className="inline-block h-2 w-2 rounded-full"
                              style={{ backgroundColor: entry.color ?? "#71717a" }}
                            />
                            {String(entry.name ?? "")}
                          </span>
                          <span className="ml-auto font-mono tabular-nums text-fg">
                            {formatPercent(Number(entry.value ?? 0))}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </TooltipBox>
                );
              }}
            />
            {allSeries.map((s) => {
              const isBaseline = s.id === "buy_and_hold_equal" || s.id === "benchmark";
              const isGoal = s.id === goalId;
              return (
                <Line
                  key={s.id}
                  type="monotone"
                  dataKey={s.id}
                  name={s.label}
                  stroke={SERIES_COLORS[s.id] ?? "#71717a"}
                  strokeWidth={isGoal ? 2.25 : isBaseline ? 1.25 : 1.5}
                  strokeDasharray={isBaseline ? "4 4" : undefined}
                  dot={false}
                  isAnimationActive={false}
                />
              );
            })}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}
