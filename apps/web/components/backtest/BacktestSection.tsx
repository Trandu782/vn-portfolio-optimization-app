"use client";

import { useMemo, useState } from "react";

import { InfoTip } from "@/components/InfoTip";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { useAppStore } from "@/lib/app-store-context";
import {
  type BacktestApiResponse,
  type UniverseReturnsMatrix,
  buildPrecomputedReturns,
  runBacktest,
} from "@/lib/backtest/client";
import {
  BACKTEST_HEADER_COPY,
  type BacktestMethodId,
  type CostMode,
  METHOD_TABS,
  buildBacktestTakeaway,
  buildBootstrapTakeaway,
} from "@/lib/backtest/glossary";
import {
  BACKTEST_NUMERIC_BOUNDS,
  clampBoundedInt,
  validateCustomWeightRows,
} from "@/lib/backtest/helpers";

import { BacktestComparisonTable } from "./BacktestComparisonTable";
import { type BacktestControlValues, BacktestControls } from "./BacktestControls";
import { BacktestDrawdownChart } from "./BacktestDrawdownChart";
import { BacktestEquityChart } from "./BacktestEquityChart";
import { BacktestPortfoliosCard } from "./BacktestPortfoliosCard";
import { BootstrapFanChart } from "./BootstrapFanChart";
import { CustomWeightsEditor } from "./CustomWeightsEditor";
import { MethodDetailDropdown } from "./MethodDetailDropdown";

interface BacktestSectionProps {
  symbols: string[];
  start: string;
  end: string;
  goalId: string;
  maxWeight: number;
  maxSectorWeight: number | null;
  sectors: Record<string, string> | null;
  targetWeights: Record<string, number>;
  returnsMatrix: UniverseReturnsMatrix | null | undefined;
}

const DEFAULT_CONTROLS: BacktestControlValues = {
  trainRatioPercent: 70,
  windowType: "rolling",
  lookbackDays: BACKTEST_NUMERIC_BOUNDS.lookbackDays.defaultValue,
  rebalanceDays: 63,
  numPaths: BACKTEST_NUMERIC_BOUNDS.numPaths.defaultValue,
  expectedBlockLength: BACKTEST_NUMERIC_BOUNDS.expectedBlockLength.defaultValue,
  horizonDays: BACKTEST_NUMERIC_BOUNDS.horizonDays.defaultValue,
  seed: "",
};

export function BacktestSection({
  symbols,
  start,
  end,
  goalId,
  maxWeight,
  maxSectorWeight,
  sectors,
  targetWeights,
  returnsMatrix,
}: BacktestSectionProps) {
  const { stressTestPortfolio, setStressTestPortfolio } = useAppStore();
  const [methodId, setMethodId] = useState<BacktestMethodId>("chronological_split");
  const [portfolioSource, setPortfolioSource] = useState<"frontier" | "custom">("frontier");
  const [showMethodDetail, setShowMethodDetail] = useState(false);
  const [controls, setControls] = useState<BacktestControlValues>(DEFAULT_CONTROLS);
  const [costMode, setCostMode] = useState<CostMode>("net");

  const [result, setResult] = useState<BacktestApiResponse | null>(null);
  const [lastRunSignature, setLastRunSignature] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCustomBootstrap =
    methodId === "block_bootstrap" && portfolioSource === "custom";
  const customValidation = useMemo(
    () => validateCustomWeightRows(stressTestPortfolio.rows),
    [stressTestPortfolio.rows],
  );

  const currentSignature = JSON.stringify({
    symbols: isCustomBootstrap ? customValidation.activeSymbols : symbols,
    start,
    end,
    maxWeight,
    maxSectorWeight,
    portfolioSource: methodId === "block_bootstrap" ? portfolioSource : "frontier",
    customWeights: isCustomBootstrap ? customValidation.normalizedTargetWeights : null,
  });
  const isOutdated =
    result !== null && lastRunSignature !== null && lastRunSignature !== currentSignature;

  async function handleRun() {
    const runSymbols = isCustomBootstrap ? customValidation.activeSymbols : symbols;
    if (runSymbols.length === 0) return;
    if (isCustomBootstrap && !customValidation.valid) return;
    setLoading(true);
    setError(null);
    try {
      const precomputed = buildPrecomputedReturns(returnsMatrix, runSymbols);
      const sanitizedControls: BacktestControlValues = {
        ...controls,
        lookbackDays: clampBoundedInt(
          controls.lookbackDays,
          BACKTEST_NUMERIC_BOUNDS.lookbackDays,
        ),
        numPaths: clampBoundedInt(controls.numPaths, BACKTEST_NUMERIC_BOUNDS.numPaths),
        expectedBlockLength: clampBoundedInt(
          controls.expectedBlockLength,
          BACKTEST_NUMERIC_BOUNDS.expectedBlockLength,
        ),
        horizonDays: clampBoundedInt(
          controls.horizonDays,
          BACKTEST_NUMERIC_BOUNDS.horizonDays,
        ),
      };
      if (
        sanitizedControls.lookbackDays !== controls.lookbackDays ||
        sanitizedControls.numPaths !== controls.numPaths ||
        sanitizedControls.expectedBlockLength !== controls.expectedBlockLength ||
        sanitizedControls.horizonDays !== controls.horizonDays
      ) {
        setControls(sanitizedControls);
      }

      let params: Record<string, unknown> = {};
      if (methodId === "chronological_split") {
        params = { train_ratio: sanitizedControls.trainRatioPercent / 100 };
      } else if (methodId === "walk_forward") {
        params = {
          window_type: sanitizedControls.windowType,
          lookback_days: sanitizedControls.lookbackDays,
          rebalance_days: sanitizedControls.rebalanceDays,
        };
      } else {
        params = {
          num_paths: sanitizedControls.numPaths,
          expected_block_length: sanitizedControls.expectedBlockLength,
          horizon_days: sanitizedControls.horizonDays,
          seed:
            sanitizedControls.seed.trim() !== ""
              ? Number(sanitizedControls.seed)
              : null,
        };
      }

      const response = await runBacktest({
        symbols: runSymbols,
        start,
        end,
        method_id: methodId,
        params,
        max_weight: isCustomBootstrap ? 1.0 : maxWeight,
        max_sector_weight: isCustomBootstrap ? null : maxSectorWeight,
        sectors,
        benchmark: "VNINDEX",
        precomputed_returns: precomputed,
        target_weights:
          methodId === "block_bootstrap"
            ? isCustomBootstrap
              ? customValidation.normalizedTargetWeights
              : targetWeights
            : null,
        portfolio_label:
          methodId === "block_bootstrap"
            ? isCustomBootstrap
              ? stressTestPortfolio.sourceLabel
              : "Frontier Mix (w*)"
            : null,
      });
      setResult(response);
      setLastRunSignature(currentSignature);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to run backtest.");
    } finally {
      setLoading(false);
    }
  }

  const takeaway = useMemo(() => {
    if (!result) return "";
    if (result.kind === "bootstrap") {
      return buildBootstrapTakeaway(result);
    }
    return buildBacktestTakeaway(result, goalId, costMode);
  }, [result, goalId, costMode]);

  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-fg">
              {BACKTEST_HEADER_COPY.title}
            </h2>
            <Badge tone="accent">{BACKTEST_HEADER_COPY.badge}</Badge>
            <InfoTip text={BACKTEST_HEADER_COPY.tip} />
          </div>
          <p className="text-sm text-fg-secondary">{BACKTEST_HEADER_COPY.subtitle}</p>
        </div>
      </div>

      {/* Method Selector Tabs */}
      <div className="grid gap-2 sm:grid-cols-3">
        {METHOD_TABS.map((tab) => {
          const active = methodId === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMethodId(tab.id)}
              className={`flex flex-col items-start rounded-lg border p-3 text-left transition-colors ${
                active
                  ? "border-accent bg-accent-subtle/40"
                  : "border-hairline bg-surface hover:border-strong"
              }`}
            >
              <span className="flex items-center text-sm font-medium text-fg">
                {tab.label}
                <InfoTip text={tab.tip} />
              </span>
              <span className="mt-0.5 text-xs text-fg-muted">{tab.term}</span>
            </button>
          );
        })}
      </div>

      <MethodDetailDropdown
        methodId={methodId}
        open={showMethodDetail}
        onToggle={() => setShowMethodDetail((prev) => !prev)}
      />

      {methodId === "block_bootstrap" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-fg-secondary">
              Portfolio to stress-test
            </span>
            <div className="inline-flex rounded-md border border-hairline bg-surface p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setPortfolioSource("frontier")}
                className={`rounded px-3 py-1 font-medium transition-colors ${
                  portfolioSource === "frontier"
                    ? "bg-accent text-white"
                    : "text-fg-secondary hover:text-fg"
                }`}
              >
                Frontier Mix
              </button>
              <button
                type="button"
                onClick={() => setPortfolioSource("custom")}
                className={`rounded px-3 py-1 font-medium transition-colors ${
                  portfolioSource === "custom"
                    ? "bg-accent text-white"
                    : "text-fg-secondary hover:text-fg"
                }`}
              >
                Custom Portfolio
              </button>
            </div>
          </div>

          {portfolioSource === "custom" && (
            <CustomWeightsEditor
              value={stressTestPortfolio}
              onChange={setStressTestPortfolio}
              sectors={sectors}
              optimizedWeights={targetWeights}
              optimizedLabel="Frontier Mix"
              disabled={loading}
            />
          )}
        </div>
      )}

      <BacktestControls
        methodId={methodId}
        values={controls}
        onChange={setControls}
        costMode={costMode}
        onCostModeChange={setCostMode}
        onRun={handleRun}
        loading={loading}
        disabled={isCustomBootstrap ? !customValidation.valid : symbols.length === 0}
        bootstrapSubtitle={
          isCustomBootstrap
            ? "Resamples your Custom Portfolio vs Equal Weight (1/N) across its active tickers"
            : undefined
        }
      />

      {error && (
        <p className="rounded-lg border border-negative/30 bg-negative-subtle px-3.5 py-2.5 text-sm text-negative">
          {error}
        </p>
      )}

      {isOutdated && (
        <p className="rounded-lg border border-warn-border bg-warn-subtle px-3.5 py-2 text-xs text-warn">
          Universe, constraints, or timeframe changed. Press{" "}
          <strong>Run out-of-sample test</strong> to refresh these results.
        </p>
      )}

      {result && (
        <div className="space-y-4">
          {takeaway && (
            <div className="rounded-lg border border-hairline bg-raised px-4 py-3 text-sm leading-relaxed text-fg">
              {takeaway}
            </div>
          )}

          {result.kind === "backtest" ? (
            <>
              <BacktestEquityChart
                result={result}
                costMode={costMode}
                goalId={goalId}
              />
              <BacktestDrawdownChart
                result={result}
                costMode={costMode}
                goalId={goalId}
              />
              <BacktestComparisonTable
                result={result}
                costMode={costMode}
                goalId={goalId}
              />
            </>
          ) : (
            <BootstrapFanChart result={result} />
          )}

          <BacktestPortfoliosCard
            result={result}
            goalId={goalId}
            sectors={sectors}
            isCustomPortfolio={
              result.kind === "bootstrap" &&
              result.portfolio_label !== "Frontier Mix (w*)" &&
              result.portfolio_label !== "Selected Mix (w*)"
            }
          />

          {result.warnings.length > 0 && (
            <details className="rounded-lg border border-hairline bg-surface px-3.5 py-2.5 text-xs text-fg-secondary">
              <summary className="cursor-pointer font-medium text-fg">
                Methodology & data notes ({result.warnings.length})
              </summary>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {result.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </Card>
  );
}
