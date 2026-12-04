"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  inputClass,
  inputCompactClass,
  selectClass,
  tableBodyCellClass,
  tableHeaderCellClass,
  tableHeaderRowClass,
  tableRowHoverClass,
} from "@/components/ui/Field";
import { UploadIcon, XIcon } from "@/components/ui/Icons";
import {
  evaluatePortfolio,
  fetchSymbols,
  type SymbolInfo,
} from "@/lib/api";
import type { StressTestPortfolioState } from "@/lib/app-store";
import { useAppStore } from "@/lib/app-store-context";
import {
  equalSplitWeightRows,
  normalizeWeightRowsTo100,
  rowsFromWeightsMap,
  sumWeightPercents,
  validateCustomWeightRows,
} from "@/lib/backtest/helpers";
import { useOptimize } from "@/lib/optimize-context";
import { usePortfolio } from "@/lib/portfolio-context";
import { parseTargetWeightsCsv } from "@/lib/rebalance-csv";

const MAX_UPLOAD_BYTES = 1_048_576;

export interface CustomWeightsEditorProps {
  value: StressTestPortfolioState;
  onChange: (next: StressTestPortfolioState) => void;
  sectors?: Record<string, string> | null;
  maxStocks?: number;
  optimizedWeights?: Record<string, number> | null;
  optimizedLabel?: string;
  disabled?: boolean;
}

export function CustomWeightsEditor({
  value,
  onChange,
  sectors,
  maxStocks = 30,
  optimizedWeights,
  optimizedLabel = "Optimized Mix",
  disabled = false,
}: CustomWeightsEditorProps) {
  const { evaluation, namedPortfolios } = usePortfolio();
  const { chosenWeights } = useOptimize();
  const { dbBackend } = useAppStore();

  const [universeSymbols, setUniverseSymbols] = useState<SymbolInfo[]>([]);
  const [query, setQuery] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [selectedSavedId, setSelectedSavedId] = useState("");
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [presetError, setPresetError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchSymbols()
      .then((res) => {
        if (mounted) {
          setUniverseSymbols(res.symbols);
        }
      })
      .catch(() => {
        // Non-fatal: users can still type a ticker directly if symbols fail to load.
      });
    return () => {
      mounted = false;
    };
  }, [dbBackend]);

  const effectiveOptimized = useMemo(
    () => optimizedWeights ?? chosenWeights,
    [optimizedWeights, chosenWeights],
  );

  const hasCurrent = Boolean(
    evaluation && Object.values(evaluation.weights).some((w) => w > 1e-6),
  );
  const hasOptimized = Boolean(
    effectiveOptimized && Object.values(effectiveOptimized).some((w) => w > 1e-6),
  );

  const existingSet = useMemo(
    () => new Set(value.rows.map((r) => r.symbol.toUpperCase())),
    [value.rows],
  );

  const suggestions = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (!q) return [];
    return universeSymbols
      .filter(
        (s) =>
          !existingSet.has(s.code.toUpperCase()) &&
          (s.code.toUpperCase().includes(q) ||
            (s.name ?? "").toUpperCase().includes(q)),
      )
      .slice(0, 8);
  }, [query, universeSymbols, existingSet]);

  const sumPercent = useMemo(() => sumWeightPercents(value.rows), [value.rows]);
  const validation = useMemo(
    () => validateCustomWeightRows(value.rows, maxStocks),
    [value.rows, maxStocks],
  );

  function addTicker(rawCode: string) {
    const code = rawCode.trim().toUpperCase();
    if (!code || existingSet.has(code) || value.rows.length >= maxStocks) {
      return;
    }
    const remaining = Math.max(0, 100 - sumPercent);
    const defaultWeight =
      remaining > 0 && remaining <= 100 ? Math.round(remaining * 100) / 100 : 0;
    onChange({
      rows: [...value.rows, { symbol: code, weight_percent: defaultWeight }],
      sourceLabel: "Custom Portfolio",
    });
    setQuery("");
    setDropdownOpen(false);
    setPresetError(null);
  }

  function updateWeight(symbol: string, rawValue: string) {
    const parsed = rawValue.trim() === "" ? 0 : Number(rawValue);
    const safeWeight = Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 0;
    onChange({
      rows: value.rows.map((r) =>
        r.symbol === symbol ? { ...r, weight_percent: safeWeight } : r,
      ),
      sourceLabel: "Custom Portfolio",
    });
    setPresetError(null);
  }

  function removeRow(symbol: string) {
    onChange({
      rows: value.rows.filter((r) => r.symbol !== symbol),
      sourceLabel: "Custom Portfolio",
    });
    setPresetError(null);
  }

  function handleUseCurrent() {
    if (!evaluation) return;
    const rows = rowsFromWeightsMap(evaluation.weights);
    if (rows.length === 0) return;
    onChange({ rows, sourceLabel: "Current Portfolio" });
    setPresetError(null);
  }

  function handleUseOptimized() {
    if (!effectiveOptimized) return;
    const rows = rowsFromWeightsMap(effectiveOptimized);
    if (rows.length === 0) return;
    onChange({ rows, sourceLabel: optimizedLabel });
    setPresetError(null);
  }

  async function handleSelectSaved(id: string) {
    setSelectedSavedId(id);
    if (!id) return;
    const saved = namedPortfolios.find((p) => p.id === id);
    if (!saved) return;
    setLoadingSaved(true);
    setPresetError(null);
    try {
      const evaluated = await evaluatePortfolio(saved.portfolio);
      const rows = rowsFromWeightsMap(evaluated.weights);
      if (rows.length === 0) {
        setPresetError(`Saved portfolio "${saved.name}" has no stock holdings.`);
        return;
      }
      onChange({ rows, sourceLabel: `Saved: ${saved.name}` });
    } catch (err: unknown) {
      setPresetError(
        err instanceof Error ? err.message : "Failed to load saved portfolio.",
      );
    } finally {
      setLoadingSaved(false);
    }
  }

  function handleEqualSplit() {
    if (value.rows.length === 0) return;
    onChange({
      rows: equalSplitWeightRows(value.rows.map((r) => r.symbol)),
      sourceLabel: "Equal Split (1/N)",
    });
    setPresetError(null);
  }

  function handleNormalize() {
    onChange({
      rows: normalizeWeightRowsTo100(value.rows),
      sourceLabel: value.sourceLabel,
    });
    setPresetError(null);
  }

  async function handleCsvUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setPresetError("CSV import: file is too large (maximum size is 1 MB).");
      return;
    }
    const text = await file.text();
    const parsed = parseTargetWeightsCsv(text);
    if (parsed.errors.length > 0) {
      setPresetError(`CSV import: ${parsed.errors.slice(0, 3).join("; ")}`);
      return;
    }
    const deduped = new Map<string, number>();
    for (const row of parsed.rows) {
      deduped.set(row.symbol, (deduped.get(row.symbol) ?? 0) + row.weight_percent);
    }
    const nextRows = Array.from(deduped.entries())
      .slice(0, maxStocks)
      .map(([symbol, weight_percent]) => ({
        symbol,
        weight_percent: Math.round(weight_percent * 100) / 100,
      }));
    if (nextRows.length === 0) {
      setPresetError("CSV import: no valid rows found.");
      return;
    }
    onChange({ rows: nextRows, sourceLabel: "Imported CSV" });
    setPresetError(null);
  }

  return (
    <div className="space-y-3 rounded-lg border border-hairline bg-raised/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-fg">Portfolio weights</span>
          <Badge tone="neutral">{value.sourceLabel}</Badge>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            disabled={disabled || !hasCurrent}
            onClick={handleUseCurrent}
          >
            Current Portfolio
          </Button>

          {namedPortfolios.length > 0 && (
            <select
              aria-label="Load saved portfolio"
              value={selectedSavedId}
              disabled={disabled || loadingSaved}
              onChange={(e) => void handleSelectSaved(e.target.value)}
              className={`${selectClass} w-auto py-1 text-xs`}
            >
              <option value="">
                {loadingSaved ? "Loading saved..." : "Saved portfolio..."}
              </option>
              {namedPortfolios.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}

          <Button
            variant="secondary"
            size="sm"
            disabled={disabled || !hasOptimized}
            onClick={handleUseOptimized}
          >
            {optimizedLabel}
          </Button>

          <Button
            variant="secondary"
            size="sm"
            disabled={disabled || value.rows.length === 0}
            onClick={handleEqualSplit}
          >
            Equal Split (1/N)
          </Button>

          <Button
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
          >
            <UploadIcon className="h-3.5 w-3.5" />
            Import CSV
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => void handleCsvUpload(e)}
          />

          {value.rows.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() =>
                onChange({ rows: [], sourceLabel: "Custom Portfolio" })
              }
            >
              Clear
            </Button>
          )}
        </div>
      </div>

      {presetError && (
        <p className="rounded-md border border-negative/30 bg-negative-subtle px-3 py-2 text-xs text-negative">
          {presetError}
        </p>
      )}

      {/* Ticker search + add */}
      <div className="relative flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <input
            type="text"
            value={query}
            disabled={disabled || value.rows.length >= maxStocks}
            placeholder={
              value.rows.length >= maxStocks
                ? `Maximum ${maxStocks} tickers reached`
                : "Search ticker to add (e.g. FPT, VNM, VCB)..."
            }
            onFocus={() => setDropdownOpen(true)}
            onBlur={() => setTimeout(() => setDropdownOpen(false), 150)}
            onChange={(e) => {
              setQuery(e.target.value);
              setDropdownOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && query.trim() !== "") {
                e.preventDefault();
                if (suggestions.length > 0) {
                  addTicker(suggestions[0].code);
                } else {
                  addTicker(query);
                }
              }
            }}
            className={inputClass}
          />
          {dropdownOpen && suggestions.length > 0 && (
            <ul className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-md border border-hairline bg-surface py-1 shadow-lg">
              {suggestions.map((s) => (
                <li key={s.code}>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      addTicker(s.code);
                    }}
                    className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-raised"
                  >
                    <span className="font-mono font-semibold text-fg">
                      {s.code}
                    </span>
                    <span className="ml-2 truncate text-fg-secondary">
                      {s.name ?? s.exchange}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={disabled || query.trim() === "" || value.rows.length >= maxStocks}
          onClick={() => addTicker(query)}
        >
          Add ticker
        </Button>
      </div>

      {/* Weights table */}
      {value.rows.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-hairline bg-surface">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className={tableHeaderRowClass}>
                <th className={tableHeaderCellClass}>Ticker</th>
                <th className={tableHeaderCellClass}>Sector</th>
                <th className={`${tableHeaderCellClass} text-right`}>Weight (%)</th>
                <th className={`${tableHeaderCellClass} w-12 text-right`}></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {value.rows.map((row) => (
                <tr key={row.symbol} className={tableRowHoverClass}>
                  <td className={`${tableBodyCellClass} font-mono font-medium text-fg`}>
                    {row.symbol}
                  </td>
                  <td className={`${tableBodyCellClass} text-xs text-fg-secondary`}>
                    {sectors?.[row.symbol] ?? "—"}
                  </td>
                  <td className={`${tableBodyCellClass} text-right`}>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.1}
                      disabled={disabled}
                      aria-label={`Weight percent for ${row.symbol}`}
                      value={row.weight_percent}
                      onChange={(e) => updateWeight(row.symbol, e.target.value)}
                      className={`${inputCompactClass} ml-auto w-24 text-right font-mono tabular-nums`}
                    />
                  </td>
                  <td className={`${tableBodyCellClass} text-right`}>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => removeRow(row.symbol)}
                      aria-label={`Remove ${row.symbol}`}
                      className="inline-flex rounded p-1 text-fg-muted hover:bg-raised hover:text-negative"
                    >
                      <XIcon className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-hairline bg-surface/60 px-4 py-5 text-center text-xs text-fg-muted">
          Add tickers above or load your Current Portfolio, a Saved Portfolio, Optimized Mix, or a CSV (`symbol,weight_percent`).
        </p>
      )}

      {/* Sum status footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`font-mono font-medium tabular-nums ${
              validation.valid
                ? "text-positive"
                : sumPercent > 0
                  ? "text-warn"
                  : "text-fg-muted"
            }`}
          >
            Total: {sumPercent.toFixed(1)}%
          </span>
          {value.rows.length > 0 && !validation.valid && validation.error && (
            <span className="text-warn">{validation.error}</span>
          )}
        </div>

        {sumPercent > 0 && Math.abs(sumPercent - 100) > 0.01 && (
          <Button
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={handleNormalize}
          >
            Normalize to 100%
          </Button>
        )}
      </div>
    </div>
  );
}
