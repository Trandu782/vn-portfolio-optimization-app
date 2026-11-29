"use client";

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
  type BacktestResponse,
  type CostMode,
  METRIC_COLUMNS,
} from "@/lib/backtest/glossary";

function fmtPct(val: number): string {
  return `${(val * 100).toFixed(2)}%`;
}

export function BacktestComparisonTable({
  result,
  costMode,
  goalId,
}: {
  result: BacktestResponse;
  costMode: CostMode;
  goalId: string;
}) {
  const showInSample = result.method_id === "chronological_split";
  const rows = [...result.strategies, ...result.baselines];

  return (
    <Card className="overflow-hidden p-0">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className={tableHeaderRowClass}>
              <th className={`${tableHeaderCellClass} sticky left-0 bg-surface`}>
                Strategy
              </th>
              {METRIC_COLUMNS.map((col) => (
                <th key={col.key} className={`${tableHeaderCellClass} text-right`}>
                  <span className="inline-flex items-center justify-end">
                    <span>
                      {col.label}
                      <span className="block text-[10px] font-normal text-fg-muted">
                        {col.sublabel}
                      </span>
                    </span>
                    <InfoTip text={col.tip} />
                  </span>
                </th>
              ))}
              {showInSample && (
                <th className={`${tableHeaderCellClass} text-right`}>
                  <span className="inline-flex items-center justify-end">
                    <span>
                      In-Sample Sharpe
                      <span className="block text-[10px] font-normal text-fg-muted">
                        Train Window
                      </span>
                    </span>
                    <InfoTip text="Sharpe ratio on the training slice used to fit weights. Compare against Out-of-Sample Sharpe to spot over-fitting." />
                  </span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {rows.map((row) => {
              const m = costMode === "net" ? row.net_metrics : row.gross_metrics;
              const isGoal = row.id === goalId;
              return (
                <tr key={row.id} className={tableRowHoverClass}>
                  <td
                    className={`${tableBodyCellClass} sticky left-0 bg-surface font-medium text-fg`}
                  >
                    <span className="inline-flex items-center gap-2">
                      {row.label}
                      {isGoal && <Badge tone="accent">Your Goal</Badge>}
                    </span>
                  </td>
                  <td className={`${tableBodyCellClass} text-right font-mono tabular-nums`}>
                    {fmtPct(m.cagr)}
                  </td>
                  <td className={`${tableBodyCellClass} text-right font-mono tabular-nums`}>
                    {fmtPct(m.annualized_volatility)}
                  </td>
                  <td className={`${tableBodyCellClass} text-right font-mono tabular-nums`}>
                    {m.sharpe.toFixed(2)}
                  </td>
                  <td
                    className={`${tableBodyCellClass} text-right font-mono tabular-nums text-negative`}
                  >
                    -{fmtPct(m.max_drawdown)}
                  </td>
                  <td className={`${tableBodyCellClass} text-right font-mono tabular-nums`}>
                    {fmtPct(m.annual_turnover)}
                  </td>
                  <td className={`${tableBodyCellClass} text-right font-mono tabular-nums`}>
                    {fmtPct(m.total_cost_drag)}
                  </td>
                  {showInSample && (
                    <td
                      className={`${tableBodyCellClass} text-right font-mono tabular-nums text-fg-secondary`}
                    >
                      {m.in_sample_sharpe !== null && m.in_sample_sharpe !== undefined
                        ? m.in_sample_sharpe.toFixed(2)
                        : "—"}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
