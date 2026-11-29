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
import { buildEquityChartData } from "@/lib/backtest/client";
import type { BacktestResponse, CostMode } from "@/lib/backtest/glossary";
import {
  AXIS_TEXT,
  AXIS_TICK,
  CHART_COLORS,
  GRID_STROKE,
  formatDateTick,
  formatLevel,
  formatSignedPercent,
} from "@/lib/chart-theme";

const SERIES_COLORS: Record<string, string> = {
  min_variance: CHART_COLORS.minVariance,
  max_sharpe: CHART_COLORS.tangency,
  equal_weight: CHART_COLORS.capitalLine,
  buy_and_hold_equal: CHART_COLORS.equalWeight,
  benchmark: CHART_COLORS.benchmark,
};

export function BacktestEquityChart({
  result,
  costMode,
  goalId,
}: {
  result: BacktestResponse;
  costMode: CostMode;
  goalId: string;
}) {
  const data = useMemo(() => buildEquityChartData(result, costMode), [result, costMode]);
  const allSeries = useMemo(
    () => [...result.strategies, ...result.baselines],
    [result],
  );

  if (data.length === 0) return null;

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-fg">
          Growth of 100 (Out-of-Sample · {costMode === "net" ? "Net" : "Gross"})
        </h3>
        <div className="flex flex-wrap items-center gap-3 text-xs text-fg-secondary">
          {allSeries.map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: SERIES_COLORS[s.id] ?? "#71717a" }}
              />
              <span className={s.id === goalId ? "font-semibold text-fg" : ""}>
                {s.label}
              </span>
            </span>
          ))}
        </div>
      </div>

      <div className="h-[280px] w-full">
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
                return (
                  <TooltipBox>
                    <p className="font-mono font-medium text-fg">{String(label ?? "")}</p>
                    <ul className="mt-1.5 space-y-1">
                      {payload.map((entry) => {
                        const val = Number(entry.value ?? 100);
                        return (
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
                              {formatLevel(val)}{" "}
                              <span className="text-fg-muted">
                                ({formatSignedPercent(val / 100 - 1)})
                              </span>
                            </span>
                          </li>
                        );
                      })}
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
                  strokeWidth={isGoal ? 2.5 : isBaseline ? 1.5 : 1.75}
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
