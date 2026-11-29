"use client";

import { useEffect, useState } from "react";

import { InfoTip } from "@/components/InfoTip";
import { Button } from "@/components/ui/Button";
import {
  type BacktestMethodId,
  CONTROL_TIPS,
  type CostMode,
} from "@/lib/backtest/glossary";
import {
  BACKTEST_NUMERIC_BOUNDS,
  type NumericBoundSpec,
  resolveBoundedInt,
} from "@/lib/backtest/helpers";

export interface BacktestControlValues {
  trainRatioPercent: number;
  windowType: "rolling" | "expanding";
  lookbackDays: number;
  rebalanceDays: number;
  numPaths: number;
  expectedBlockLength: number;
  horizonDays: number;
  seed: string;
}

function DraftNumberInput({
  value,
  bounds,
  step,
  className,
  onCommit,
}: {
  value: number;
  bounds: NumericBoundSpec;
  step?: number;
  className?: string;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(() => String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  return (
    <input
      type="number"
      min={bounds.min}
      max={bounds.max}
      step={step}
      value={draft}
      onFocus={() => {
        setFocused(true);
        setDraft(String(value));
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw.trim() !== "") {
          const parsed = Number(raw);
          if (Number.isFinite(parsed)) {
            const rounded = Math.round(parsed);
            if (rounded >= bounds.min && rounded <= bounds.max) {
              onCommit(rounded);
            }
          }
        }
      }}
      onBlur={() => {
        setFocused(false);
        const next = resolveBoundedInt(draft, bounds);
        setDraft(String(next));
        onCommit(next);
      }}
      className={className}
    />
  );
}

export function BacktestControls({
  methodId,
  values,
  onChange,
  costMode,
  onCostModeChange,
  onRun,
  loading,
  disabled,
  bootstrapSubtitle,
}: {
  methodId: BacktestMethodId;
  values: BacktestControlValues;
  onChange: (next: BacktestControlValues) => void;
  costMode: CostMode;
  onCostModeChange: (mode: CostMode) => void;
  onRun: () => void;
  loading: boolean;
  disabled: boolean;
  bootstrapSubtitle?: string;
}) {
  return (
    <div className="space-y-4 rounded-lg border border-hairline bg-raised/50 p-4">
      {methodId === "chronological_split" && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block space-y-1.5 text-sm">
            <span className="flex items-center font-medium text-fg">
              Training share (%)
              <InfoTip text={CONTROL_TIPS.trainRatio} />
            </span>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={50}
                max={90}
                step={5}
                value={values.trainRatioPercent}
                onChange={(e) =>
                  onChange({ ...values, trainRatioPercent: Number(e.target.value) })
                }
                className="w-full accent-accent"
              />
              <span className="w-12 text-right font-mono text-xs tabular-nums text-fg">
                {values.trainRatioPercent}%
              </span>
            </div>
            <p className="text-xs text-fg-muted">
              First {values.trainRatioPercent}% fits weights · Last{" "}
              {100 - values.trainRatioPercent}% tests unseen
            </p>
          </label>
        </div>
      )}

      {methodId === "walk_forward" && (
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block space-y-1.5 text-sm">
            <span className="flex items-center font-medium text-fg">
              History mode
              <InfoTip text={CONTROL_TIPS.windowType} />
            </span>
            <select
              value={values.windowType}
              onChange={(e) =>
                onChange({
                  ...values,
                  windowType: e.target.value === "expanding" ? "expanding" : "rolling",
                })
              }
              className="w-full rounded-md border border-hairline bg-surface px-3 py-2 text-sm text-fg focus:border-accent focus:outline-none"
            >
              <option value="rolling">Rolling (adapt to recent market)</option>
              <option value="expanding">Expanding (use all history)</option>
            </select>
          </label>

          <label className="block space-y-1.5 text-sm">
            <span className="flex items-center font-medium text-fg">
              Lookback window (L)
              <InfoTip text={CONTROL_TIPS.lookbackDays} />
            </span>
            <DraftNumberInput
              value={values.lookbackDays}
              bounds={BACKTEST_NUMERIC_BOUNDS.lookbackDays}
              onCommit={(lookbackDays) => onChange({ ...values, lookbackDays })}
              className="w-full rounded-md border border-hairline bg-surface px-3 py-2 font-mono text-sm tabular-nums text-fg focus:border-accent focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5 text-sm">
            <span className="flex items-center font-medium text-fg">
              Rebalance frequency (H)
              <InfoTip text={CONTROL_TIPS.rebalanceDays} />
            </span>
            <select
              value={values.rebalanceDays}
              onChange={(e) =>
                onChange({ ...values, rebalanceDays: Number(e.target.value) })
              }
              className="w-full rounded-md border border-hairline bg-surface px-3 py-2 text-sm text-fg focus:border-accent focus:outline-none"
            >
              <option value={63}>Quarterly (63 days)</option>
              <option value={21}>Monthly (21 days)</option>
            </select>
          </label>
        </div>
      )}

      {methodId === "block_bootstrap" && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block space-y-1.5 text-sm">
            <span className="flex items-center font-medium text-fg">
              Simulated paths
              <InfoTip text={CONTROL_TIPS.numPaths} />
            </span>
            <DraftNumberInput
              value={values.numPaths}
              bounds={BACKTEST_NUMERIC_BOUNDS.numPaths}
              step={100}
              onCommit={(numPaths) => onChange({ ...values, numPaths })}
              className="w-full rounded-md border border-hairline bg-surface px-3 py-2 font-mono text-sm tabular-nums text-fg focus:border-accent focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5 text-sm">
            <span className="flex items-center font-medium text-fg">
              Average block length (b)
              <InfoTip text={CONTROL_TIPS.expectedBlockLength} />
            </span>
            <DraftNumberInput
              value={values.expectedBlockLength}
              bounds={BACKTEST_NUMERIC_BOUNDS.expectedBlockLength}
              onCommit={(expectedBlockLength) =>
                onChange({ ...values, expectedBlockLength })
              }
              className="w-full rounded-md border border-hairline bg-surface px-3 py-2 font-mono text-sm tabular-nums text-fg focus:border-accent focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5 text-sm">
            <span className="flex items-center font-medium text-fg">
              Test horizon (days)
              <InfoTip text={CONTROL_TIPS.horizonDays} />
            </span>
            <DraftNumberInput
              value={values.horizonDays}
              bounds={BACKTEST_NUMERIC_BOUNDS.horizonDays}
              onCommit={(horizonDays) => onChange({ ...values, horizonDays })}
              className="w-full rounded-md border border-hairline bg-surface px-3 py-2 font-mono text-sm tabular-nums text-fg focus:border-accent focus:outline-none"
            />
          </label>

          <label className="block space-y-1.5 text-sm">
            <span className="flex items-center font-medium text-fg">
              Random seed (optional)
              <InfoTip text={CONTROL_TIPS.seed} />
            </span>
            <input
              type="number"
              placeholder="Auto"
              value={values.seed}
              onChange={(e) => onChange({ ...values, seed: e.target.value })}
              className="w-full rounded-md border border-hairline bg-surface px-3 py-2 font-mono text-sm tabular-nums text-fg focus:border-accent focus:outline-none"
            />
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        {methodId !== "block_bootstrap" ? (
          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-md border border-hairline bg-surface p-0.5 text-xs">
              <button
                type="button"
                onClick={() => onCostModeChange("net")}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  costMode === "net"
                    ? "bg-accent text-white"
                    : "text-fg-secondary hover:text-fg"
                }`}
              >
                After fees & tax (Net)
              </button>
              <button
                type="button"
                onClick={() => onCostModeChange("gross")}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  costMode === "gross"
                    ? "bg-accent text-white"
                    : "text-fg-secondary hover:text-fg"
                }`}
              >
                Before fees (Gross)
              </button>
            </div>
            <InfoTip text={CONTROL_TIPS.costMode} />
          </div>
        ) : (
          <span className="text-xs text-fg-muted">
            {bootstrapSubtitle ??
              "Resamples your selected Frontier portfolio vs Equal Weight (1/N)"}
          </span>
        )}

        <Button onClick={onRun} disabled={disabled || loading} variant="primary">
          {loading ? "Running test..." : "Run out-of-sample test"}
        </Button>
      </div>
    </div>
  );
}
