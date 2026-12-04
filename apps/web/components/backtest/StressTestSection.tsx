"use client";

import { useEffect, useMemo, useState } from "react";

import { InfoTip } from "@/components/InfoTip";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { fetchV2Universe } from "@/lib/api";
import { useAppStore } from "@/lib/app-store-context";
import {
  type BacktestApiResponse,
  buildPrecomputedReturns,
  runBacktest,
} from "@/lib/backtest/client";
import {
  METHOD_TABS,
  buildBootstrapTakeaway,
} from "@/lib/backtest/glossary";
import {
  BACKTEST_NUMERIC_BOUNDS,
  clampBoundedInt,
  validateCustomWeightRows,
} from "@/lib/backtest/helpers";
import { useUniverse } from "@/lib/universe-context";

import { type BacktestControlValues, BacktestControls } from "./BacktestControls";
import { BacktestPortfoliosCard } from "./BacktestPortfoliosCard";
import { BootstrapFanChart } from "./BootstrapFanChart";
import { CustomWeightsEditor } from "./CustomWeightsEditor";
import { MethodDetailDropdown } from "./MethodDetailDropdown";

interface StressTestSectionProps {
  start: string;
  end: string;
  windowError?: string | null;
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

const BOOTSTRAP_TAB = METHOD_TABS.find((t) => t.id === "block_bootstrap");

export function StressTestSection({
  start,
  end,
  windowError = null,
}: StressTestSectionProps) {
  const { stressTestPortfolio, setStressTestPortfolio, dbBackend } = useAppStore();
  const { selection } = useUniverse();

  const [sectors, setSectors] = useState<Record<string, string>>({});
  const [showMethodDetail, setShowMethodDetail] = useState(false);
  const [controls, setControls] = useState<BacktestControlValues>(DEFAULT_CONTROLS);
  const [result, setResult] = useState<BacktestApiResponse | null>(null);
  const [lastRunSignature, setLastRunSignature] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchV2Universe({ preset: "all_stocks" })
      .then((payload) => {
        if (!mounted) return;
        const map: Record<string, string> = {};
        for (const item of payload.kept ?? []) {
          if (item.sector) {
            map[item.ticker] = item.sector;
          }
        }
        setSectors(map);
      })
      .catch(() => {
        // Non-fatal: sector labels fall back to "Unknown" / "—".
      });
    return () => {
      mounted = false;
    };
  }, [dbBackend]);

  const validation = useMemo(
    () => validateCustomWeightRows(stressTestPortfolio.rows),
    [stressTestPortfolio.rows],
  );

  const currentSignature = useMemo(
    () =>
      JSON.stringify({
        activeSymbols: validation.activeSymbols,
        normalizedTargetWeights: validation.normalizedTargetWeights,
        start,
        end,
      }),
    [validation.activeSymbols, validation.normalizedTargetWeights, start, end],
  );

  const isOutdated =
    result !== null && lastRunSignature !== null && lastRunSignature !== currentSignature;

  async function handleRun() {
    if (!validation.valid || windowError) return;
    setLoading(true);
    setError(null);
    try {
      const sanitizedControls: BacktestControlValues = {
        ...controls,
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
        sanitizedControls.numPaths !== controls.numPaths ||
        sanitizedControls.expectedBlockLength !== controls.expectedBlockLength ||
        sanitizedControls.horizonDays !== controls.horizonDays
      ) {
        setControls(sanitizedControls);
      }

      const canReuseUniverse =
        selection !== null &&
        selection.start === start &&
        selection.end === end;
      const precomputed = canReuseUniverse
        ? buildPrecomputedReturns(
            selection.result.returns_matrix,
            validation.activeSymbols,
          )
        : null;

      const response = await runBacktest({
        symbols: validation.activeSymbols,
        start,
        end,
        method_id: "block_bootstrap",
        params: {
          num_paths: sanitizedControls.numPaths,
          expected_block_length: sanitizedControls.expectedBlockLength,
          horizon_days: sanitizedControls.horizonDays,
          seed:
            sanitizedControls.seed.trim() !== ""
              ? Number(sanitizedControls.seed)
              : null,
        },
        max_weight: 1.0,
        sectors: Object.keys(sectors).length > 0 ? sectors : null,
        benchmark: "VNINDEX",
        precomputed_returns: precomputed,
        target_weights: validation.normalizedTargetWeights,
        portfolio_label: stressTestPortfolio.sourceLabel,
      });
      setResult(response);
      setLastRunSignature(currentSignature);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to run stress-test resampling.",
      );
    } finally {
      setLoading(false);
    }
  }

  const takeaway = useMemo(() => {
    if (!result || result.kind !== "bootstrap") return "";
    return buildBootstrapTakeaway(result);
  }, [result]);

  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-fg">
              Stress-Test Resampling
            </h2>
            <Badge tone="accent">Stationary Block Bootstrap</Badge>
            {BOOTSTRAP_TAB && <InfoTip text={BOOTSTRAP_TAB.tip} />}
          </div>
          <p className="text-sm text-fg-secondary">
            Stress-test any portfolio mix by sampling multi-week historical blocks from{" "}
            <span className="font-mono text-fg">{start}</span> to{" "}
            <span className="font-mono text-fg">{end}</span>—no Optimize run required.
          </p>
        </div>
      </div>

      <MethodDetailDropdown
        methodId="block_bootstrap"
        open={showMethodDetail}
        onToggle={() => setShowMethodDetail((prev) => !prev)}
      />

      <CustomWeightsEditor
        value={stressTestPortfolio}
        onChange={setStressTestPortfolio}
        sectors={sectors}
        disabled={loading}
      />

      <BacktestControls
        methodId="block_bootstrap"
        values={controls}
        onChange={setControls}
        costMode="net"
        onCostModeChange={() => {}}
        onRun={() => void handleRun()}
        loading={loading}
        disabled={!validation.valid || Boolean(windowError)}
        bootstrapSubtitle="Resamples your Custom Portfolio vs Equal Weight (1/N) across its active tickers"
      />

      {windowError && (
        <p className="rounded-lg border border-negative/30 bg-negative-subtle px-3.5 py-2.5 text-sm text-negative">
          {windowError}
        </p>
      )}

      {error && (
        <p className="rounded-lg border border-negative/30 bg-negative-subtle px-3.5 py-2.5 text-sm text-negative">
          {error}
        </p>
      )}

      {isOutdated && (
        <p className="rounded-lg border border-warn-border bg-warn-subtle px-3.5 py-2 text-xs text-warn">
          Portfolio weights or timeframe changed. Press{" "}
          <strong>Run out-of-sample test</strong> to refresh these results.
        </p>
      )}

      {result && result.kind === "bootstrap" && (
        <div className="space-y-4">
          {takeaway && (
            <div className="rounded-lg border border-hairline bg-raised px-4 py-3 text-sm leading-relaxed text-fg">
              {takeaway}
            </div>
          )}

          <BootstrapFanChart result={result} />

          <BacktestPortfoliosCard
            result={result}
            goalId=""
            sectors={sectors}
            isCustomPortfolio
          />

          {result.warnings.length > 0 && (
            <details className="rounded-lg border border-hairline bg-surface px-3.5 py-2.5 text-xs text-fg-secondary">
              <summary className="cursor-pointer font-medium text-fg">
                Methodology &amp; data notes ({result.warnings.length})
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
