"use client";

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { TooltipBox } from "@/components/charts/TooltipBox";
import { InfoTip } from "@/components/InfoTip";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import {
  tableBodyCellClass,
  tableHeaderCellClass,
  tableHeaderRowClass,
  tableRowHoverClass,
} from "@/components/ui/Field";
import {
  type BacktestApiResponse,
} from "@/lib/backtest/client";
import {
  type BacktestMethodId,
  type BacktestSeriesResponse,
  PORTFOLIOS_USED_COPY,
} from "@/lib/backtest/glossary";
import {
  type PortfolioWeightColumn,
  buildPortfolioWeightRows,
  buildSectorAllocationRows,
  buildWeightTimelineData,
} from "@/lib/backtest/helpers";
import { AXIS_TEXT, AXIS_TICK, GRID_STROKE, formatDateTick } from "@/lib/chart-theme";

const TIMELINE_PALETTE = [
  "#3b82f6",
  "#4cc38a",
  "#e0a243",
  "#8b5cf6",
  "#0ea5e9",
  "#ec4899",
  "#14b8a6",
  "#71717a",
];

function fmtPct(weight: number): string {
  if (weight < 1e-6) return "—";
  return `${(weight * 100).toFixed(1)}%`;
}

export function BacktestPortfoliosCard({
  result,
  goalId,
  sectors,
  isCustomPortfolio = false,
}: {
  result: BacktestApiResponse;
  goalId: string;
  sectors: Record<string, string> | null;
  isCustomPortfolio?: boolean;
}) {
  const [hideZero, setHideZero] = useState(true);
  const [snapshotMode, setSnapshotMode] = useState<string>("latest");
  const [timelineGoalId, setTimelineGoalId] = useState<string>(goalId);

  const methodId = result.method_id as BacktestMethodId;
  const subtitle =
    result.kind === "bootstrap" && isCustomPortfolio
      ? "Your fixed custom weights tested side-by-side against Equal Weight (1/N) across its active tickers."
      : (PORTFOLIOS_USED_COPY.subtitles[methodId] ?? "");

  const isWalkForward = result.kind === "backtest" && result.method_id === "walk_forward";
  const rebalanceDates = useMemo(
    () => (result.kind === "backtest" ? result.rebalance_dates : []),
    [result],
  );

  // Resolve the active columns depending on method & snapshot selection
  const columns: PortfolioWeightColumn[] = useMemo(() => {
    if (result.kind === "bootstrap") {
      return [
        {
          id: "target",
          label: result.portfolio_label || "Selected Mix (w*)",
          weights: result.target_weights ?? {},
        },
        { id: "equal_weight", label: "Equal Weight (1/N)", weights: result.equal_weights ?? {} },
      ];
    }

    const pickWeights = (s: BacktestSeriesResponse): Record<string, number> => {
      const snaps = s.weight_snapshots ?? [];
      if (!isWalkForward || snaps.length === 0) {
        return snaps[0]?.weights ?? s.average_weights ?? {};
      }
      if (snapshotMode === "average") {
        return s.average_weights ?? {};
      }
      if (snapshotMode === "latest") {
        return snaps[snaps.length - 1]?.weights ?? {};
      }
      return snaps.find((snap) => snap.date === snapshotMode)?.weights ?? snaps[snaps.length - 1]?.weights ?? {};
    };

    return result.strategies.map((s) => ({
      id: s.id,
      label: s.label,
      weights: pickWeights(s),
    }));
  }, [result, isWalkForward, snapshotMode]);

  const sortColId =
    result.kind === "bootstrap"
      ? "target"
      : (columns.find((c) => c.id === goalId)?.id ?? columns[0]?.id ?? "");

  const { rows, activeCount, hiddenZeroCount } = useMemo(
    () => buildPortfolioWeightRows(columns, sortColId, sectors, hideZero),
    [columns, sortColId, sectors, hideZero],
  );

  const focusedWeights = useMemo(() => {
    const col = columns.find((c) => c.id === sortColId) ?? columns[0];
    return col?.weights ?? {};
  }, [columns, sortColId]);

  const sectorRows = useMemo(
    () => buildSectorAllocationRows(focusedWeights, sectors),
    [focusedWeights, sectors],
  );

  const timelineSeries = useMemo(() => {
    if (!isWalkForward || result.kind !== "backtest") return undefined;
    return (
      result.strategies.find((s) => s.id === timelineGoalId) ??
      result.strategies.find((s) => s.id === goalId) ??
      result.strategies[0]
    );
  }, [isWalkForward, result, timelineGoalId, goalId]);

  const timeline = useMemo(
    () => buildWeightTimelineData(timelineSeries, 7),
    [timelineSeries],
  );

  const latestRebalanceDate = rebalanceDates[rebalanceDates.length - 1] ?? "";

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold text-fg">
              {PORTFOLIOS_USED_COPY.title}
            </h3>
            <InfoTip text={PORTFOLIOS_USED_COPY.tip} />
          </div>
          <p className="text-xs text-fg-secondary">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-fg-muted">
            Showing {activeCount} active · {hiddenZeroCount} at 0%
          </span>
          <button
            type="button"
            onClick={() => setHideZero((prev) => !prev)}
            className="inline-flex items-center rounded-md border border-hairline bg-surface px-2.5 py-1 text-xs font-medium text-fg-secondary transition-colors hover:border-strong hover:text-fg"
          >
            {hideZero ? "Show 0% tickers" : "Hide 0% tickers"}
          </button>
          <InfoTip text={PORTFOLIOS_USED_COPY.tips.hideZero} />
        </div>
      </div>

      {isWalkForward && result.kind === "backtest" && (
        <div className="space-y-4 rounded-lg border border-hairline bg-raised/40 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex flex-wrap items-center gap-2 text-xs font-medium text-fg">
              <span className="flex items-center">
                Rebalance snapshot
                <InfoTip text={PORTFOLIOS_USED_COPY.tips.snapshotSelector} />
              </span>
              <select
                value={snapshotMode}
                onChange={(e) => setSnapshotMode(e.target.value)}
                className="rounded-md border border-hairline bg-surface px-2.5 py-1.5 font-mono text-xs text-fg focus:border-accent focus:outline-none"
              >
                <option value="latest">
                  Latest rebalance ({latestRebalanceDate})
                </option>
                <option value="average">
                  Average across {rebalanceDates.length} rebalances
                </option>
                {[...rebalanceDates].reverse().map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 flex items-center text-xs text-fg-secondary">
                Weight timeline
                <InfoTip text={PORTFOLIOS_USED_COPY.tips.weightTimeline} />
              </span>
              {result.strategies.map((s) => {
                const active = (timelineSeries?.id ?? "") === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setTimelineGoalId(s.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      active
                        ? "bg-accent text-white"
                        : "border border-hairline bg-surface text-fg-secondary hover:text-fg"
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          {timeline.rows.length > 0 && (
            <div className="h-[200px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={timeline.rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={formatDateTick}
                    tick={AXIS_TICK}
                    stroke={AXIS_TEXT}
                    minTickGap={24}
                  />
                  <YAxis
                    tickFormatter={(v: number) => `${v}%`}
                    tick={AXIS_TICK}
                    stroke={AXIS_TEXT}
                    width={42}
                    domain={[0, 100]}
                  />
                  <Tooltip
                    content={({ active, label, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const nonZero = payload.filter((p) => Number(p.value ?? 0) > 0);
                      return (
                        <TooltipBox>
                          <p className="font-mono font-medium text-fg">{String(label ?? "")}</p>
                          <ul className="mt-1.5 space-y-0.5 text-xs">
                            {nonZero.map((entry) => (
                              <li key={String(entry.dataKey)} className="flex items-center gap-3">
                                <span className="flex items-center gap-1.5 text-fg-secondary">
                                  <span
                                    className="inline-block h-2 w-2 rounded-sm"
                                    style={{ backgroundColor: entry.color ?? "#71717a" }}
                                  />
                                  {String(entry.name)}
                                </span>
                                <span className="ml-auto font-mono tabular-nums text-fg">
                                  {Number(entry.value ?? 0).toFixed(1)}%
                                </span>
                              </li>
                            ))}
                          </ul>
                        </TooltipBox>
                      );
                    }}
                  />
                  {timeline.keys.map((key, idx) => (
                    <Bar
                      key={key}
                      dataKey={key}
                      name={key}
                      stackId="weights"
                      fill={
                        key === "Other"
                          ? "#71717a"
                          : TIMELINE_PALETTE[idx % TIMELINE_PALETTE.length]
                      }
                      isAnimationActive={false}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}

      {/* Side-by-side Weights Table */}
      <div className="overflow-x-auto rounded-lg border border-hairline">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className={tableHeaderRowClass}>
              <th className={`${tableHeaderCellClass} sticky left-0 bg-surface`}>Ticker</th>
              <th className={tableHeaderCellClass}>Sector</th>
              {columns.map((col) => {
                const isGoal =
                  result.kind === "bootstrap" ? col.id === "target" : col.id === goalId;
                return (
                  <th key={col.id} className={`${tableHeaderCellClass} text-right`}>
                    <span className="inline-flex items-center justify-end gap-1.5">
                      {col.label}
                      {isGoal &&
                        (isCustomPortfolio && result.kind === "bootstrap" ? (
                          <Badge tone="neutral">Custom</Badge>
                        ) : (
                          <Badge tone="accent">Your Goal</Badge>
                        ))}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {rows.map((row) => (
              <tr key={row.symbol} className={tableRowHoverClass}>
                <td className={`${tableBodyCellClass} sticky left-0 bg-surface font-mono font-medium text-fg`}>
                  {row.symbol}
                </td>
                <td className={`${tableBodyCellClass} text-xs text-fg-secondary`}>
                  {row.sector}
                </td>
                {columns.map((col) => {
                  const w = row.weights[col.id] ?? 0;
                  return (
                    <td
                      key={col.id}
                      className={`${tableBodyCellClass} text-right font-mono tabular-nums ${
                        w < 1e-6 ? "text-fg-muted" : "text-fg"
                      }`}
                    >
                      {fmtPct(w)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Compact Sector Breakdown */}
      {sectorRows.length > 0 && (
        <div className="space-y-2 pt-1">
          <div className="flex items-center text-xs font-medium text-fg-secondary">
            Sector breakdown ({columns.find((c) => c.id === sortColId)?.label ?? "Selected"})
            <InfoTip text={PORTFOLIOS_USED_COPY.tips.sectorBreakdown} />
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {sectorRows.map((sr) => (
              <div key={sr.sector} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="truncate text-fg-secondary">{sr.sector}</span>
                  <span className="font-mono tabular-nums text-fg">
                    {(sr.weight * 100).toFixed(1)}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{ width: `${Math.min(100, sr.weight * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
