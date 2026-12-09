"use client";

import { Fragment, useEffect, useRef, useState } from "react";

import { InfoTip } from "@/components/InfoTip";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  tableBodyCellClass,
  tableHeaderCellClass,
  tableHeaderRowClass,
  tableRowHoverClass,
} from "@/components/ui/Field";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/Icons";
import { formatPercent, formatSignedPercent } from "@/lib/chart-theme";
import {
  formatMarketCapTrillion,
  isRowGreyed,
  rankInfluentialTickers,
  rowBadge,
  sectorSelectionSummary,
  type InfluenceRankMode,
  type SectorRow,
  type SectorSortKey,
  type SortDirection,
} from "@/lib/sector-analysis";

const COLUMNS: Array<{
  key: SectorSortKey;
  label: string;
  tip: string;
  numeric?: boolean;
}> = [
  { key: "name", label: "Sector", tip: "ICB level-2 sector name." },
  {
    key: "period_return",
    label: "Period",
    tip: "Return of the sector index over the window.",
    numeric: true,
  },
  {
    key: "excess_return",
    label: "Excess",
    tip: "Sector return minus the benchmark's over the window.",
    numeric: true,
  },
  {
    key: "beta",
    label: "Beta",
    tip: "Sensitivity to the benchmark; 1 means it moves with it.",
    numeric: true,
  },
  {
    key: "r_squared",
    label: "R\u00b2",
    tip: "How much of the sector's move the benchmark explains (0-1).",
    numeric: true,
  },
  {
    key: "annualized_volatility",
    label: "Volatility",
    tip: "Annualised standard deviation of daily returns.",
    numeric: true,
  },
  {
    key: "constituent_count",
    label: "Constituents",
    tip: "Stocks in the sector index; default-excluded names are not counted.",
    numeric: true,
  },
];

function percentCell(value: number | null, signed: boolean): string {
  if (value === null) return "\u2014";
  return signed ? formatSignedPercent(value / 100) : formatPercent(value / 100);
}

function numberCell(value: number | null, digits: number): string {
  return value === null ? "\u2014" : value.toFixed(digits);
}

function signedPointsCell(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "\u2014";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}% pts`;
}

function signedPointsCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "\u2014";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}%`;
}

function signedToneClass(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "text-fg-muted";
  }
  if (value > 0) return "text-positive";
  if (value < 0) return "text-negative";
  return "text-fg-secondary";
}

export function SectorBetaTable({
  rows,
  selected,
  onToggle,
  onToggleAll,
  sortKey,
  sortDirection,
  onSort,
  onSelectTicker,
}: {
  rows: SectorRow[];
  selected: Set<string>;
  onToggle: (name: string) => void;
  onToggleAll: () => void;
  sortKey: SectorSortKey;
  sortDirection: SortDirection;
  onSort: (key: SectorSortKey) => void;
  onSelectTicker?: (ticker: string) => void;
}) {
  const checkboxRef = useRef<HTMLInputElement>(null);
  const [expandedSectors, setExpandedSectors] = useState<Set<string>>(() => new Set());
  const [showInlineDrivers, setShowInlineDrivers] = useState(false);
  const [rankMode, setRankMode] = useState<InfluenceRankMode>("weight");
  const [showTop10BySector, setShowTop10BySector] = useState<Set<string>>(() => new Set());

  const { selectableCount, allSelected, someSelected } = sectorSelectionSummary(rows, selected);
  const hasAnyDetails = rows.some(
    (row) => row.status === "ok" && row.constituentDetails.length > 0,
  );

  useEffect(() => {
    if (checkboxRef.current) {
      checkboxRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  function toggleExpandedSector(sector: string) {
    setExpandedSectors((prev) => {
      const next = new Set(prev);
      if (next.has(sector)) next.delete(sector);
      else next.add(sector);
      return next;
    });
  }

  function toggleTop10(sector: string) {
    setShowTop10BySector((prev) => {
      const next = new Set(prev);
      if (next.has(sector)) next.delete(sector);
      else next.add(sector);
      return next;
    });
  }

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-fg">Sector beta &amp; performance</h2>
          <p className="mt-1 text-xs text-fg-muted">
            How each sector moved and how sensitive it is to the benchmark. Beta above 1 means it
            swings more than the market; excess return is the period return minus the benchmark&apos;s.
            Tick the sectors to send to the Optimizer, or expand a sector to inspect its key drivers.
          </p>
        </div>
        {hasAnyDetails && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setShowInlineDrivers((current) => !current)}
            aria-pressed={showInlineDrivers}
          >
            {showInlineDrivers ? "Hide top drivers" : "Show top drivers"}
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-hairline">
        <table className="min-w-full text-sm">
          <caption className="sr-only">
            Sortable sector performance and risk metrics with a send-to-Optimizer checkbox.
          </caption>
          <thead>
            <tr className={tableHeaderRowClass}>
              <th scope="col" className="px-3 py-2.5">
                <input
                  ref={checkboxRef}
                  type="checkbox"
                  disabled={selectableCount === 0}
                  checked={allSelected}
                  onChange={onToggleAll}
                  aria-label={allSelected ? "Clear all sectors" : "Select all sectors"}
                  className="h-4 w-4 accent-accent"
                />
              </th>
              {COLUMNS.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={`${tableHeaderCellClass} ${column.numeric ? "text-right" : ""}`}
                >
                  <button
                    type="button"
                    onClick={() => onSort(column.key)}
                    className="inline-flex items-center gap-1 transition-colors duration-150 ease-unslop hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-sm"
                    aria-label={`Sort by ${column.label}`}
                  >
                    <span>{column.label}</span>
                    {sortKey === column.key ? (
                      sortDirection === "asc" ? (
                        <ChevronUpIcon size={13} />
                      ) : (
                        <ChevronDownIcon size={13} />
                      )
                    ) : null}
                  </button>
                  <InfoTip text={column.tip} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => {
              const greyed = isRowGreyed(row);
              const badge = rowBadge(row);
              const canExpand = row.status === "ok" && row.constituentDetails.length > 0;
              const isExpanded = canExpand && expandedSectors.has(row.name);
              const limit = showTop10BySector.has(row.name) ? 10 : 5;
              const drivers = canExpand
                ? rankInfluentialTickers(row.constituentDetails, rankMode, limit)
                : [];
              const inlineTop3 =
                showInlineDrivers && canExpand
                  ? rankInfluentialTickers(row.constituentDetails, rankMode, 3)
                  : [];
              const panelId = `sector-drivers-${rowIndex}`;

              return (
                <Fragment key={row.name}>
                  <tr
                    className={`${tableRowHoverClass} ${greyed ? "opacity-50" : ""}`}
                  >
                    <td className="px-3 py-3 align-top">
                      <input
                        type="checkbox"
                        disabled={greyed}
                        checked={!greyed && selected.has(row.name)}
                        onChange={() => onToggle(row.name)}
                        aria-label={`Send ${row.name} to the Optimizer`}
                        className="mt-0.5 h-4 w-4 accent-accent"
                      />
                    </td>
                    <th
                      scope="row"
                      className={`${tableBodyCellClass} text-left font-medium text-fg`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        {canExpand ? (
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            aria-controls={panelId}
                            onClick={() => toggleExpandedSector(row.name)}
                            className="inline-flex items-center gap-1.5 rounded-sm text-left font-medium text-fg transition-colors duration-150 ease-unslop hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            {isExpanded ? (
                              <ChevronUpIcon size={14} className="shrink-0 text-fg-muted" />
                            ) : (
                              <ChevronDownIcon size={14} className="shrink-0 text-fg-muted" />
                            )}
                            <span>{row.name}</span>
                          </button>
                        ) : (
                          <span>{row.name}</span>
                        )}
                        {badge && (
                          <Badge tone={badge.tone === "warning" ? "warn" : "neutral"}>
                            {badge.label}
                          </Badge>
                        )}
                        {row.capOff && (
                          <span
                            title={row.capOffReason ?? "The single-stock cap could not be applied."}
                            className="rounded-md border border-strong bg-raised px-2 py-0.5 font-mono text-xs text-fg-secondary"
                          >
                            cap off
                          </span>
                        )}
                      </div>
                      {inlineTop3.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-5">
                          {inlineTop3.map((item) => {
                            const label =
                              rankMode === "weight"
                                ? `${item.ticker} ${(item.weight * 100).toFixed(1)}%`
                                : `${item.ticker} ${signedPointsCompact(item.return_contribution)}`;
                            return (
                              <button
                                key={item.ticker}
                                type="button"
                                onClick={() => onSelectTicker?.(item.ticker)}
                                className="rounded border border-hairline bg-raised px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-fg-secondary transition-colors duration-150 ease-unslop hover:border-strong hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </th>
                    <td
                      className={`${tableBodyCellClass} text-right font-mono tabular-nums text-fg`}
                    >
                      {percentCell(row.periodReturn, true)}
                    </td>
                    <td
                      className={`${tableBodyCellClass} text-right font-mono tabular-nums text-fg`}
                    >
                      {percentCell(row.excessReturn, true)}
                    </td>
                    <td
                      className={`${tableBodyCellClass} text-right font-mono tabular-nums text-fg`}
                    >
                      {numberCell(row.beta, 2)}
                    </td>
                    <td
                      className={`${tableBodyCellClass} text-right font-mono tabular-nums text-fg-secondary`}
                    >
                      {numberCell(row.rSquared, 2)}
                    </td>
                    <td
                      className={`${tableBodyCellClass} text-right font-mono tabular-nums text-fg-secondary`}
                    >
                      {percentCell(row.volatility, false)}
                    </td>
                    <td
                      className={`${tableBodyCellClass} text-right font-mono tabular-nums text-fg`}
                    >
                      {row.constituentCount}
                      {row.defaultExcludedCount > 0 && (
                        <span className="ml-1 text-xs text-fg-muted">
                          (-{row.defaultExcludedCount})
                        </span>
                      )}
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr id={panelId} className="border-b border-hairline bg-raised/40">
                      <td colSpan={8} className="px-4 py-3">
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-medium text-fg-secondary">
                              Most influential tickers ({drivers.length} of{" "}
                              {row.constituentDetails.length})
                            </span>
                            <div className="flex flex-wrap items-center gap-2">
                              <div
                                role="group"
                                aria-label="Rank influential tickers"
                                className="inline-flex items-center rounded-md border border-hairline bg-surface p-0.5 text-xs"
                              >
                                <button
                                  type="button"
                                  onClick={() => setRankMode("weight")}
                                  aria-pressed={rankMode === "weight"}
                                  className={`rounded px-2.5 py-1 font-medium transition-colors duration-150 ease-unslop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                                    rankMode === "weight"
                                      ? "bg-raised text-fg"
                                      : "text-fg-muted hover:text-fg"
                                  }`}
                                >
                                  By weight
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRankMode("impact")}
                                  aria-pressed={rankMode === "impact"}
                                  className={`rounded px-2.5 py-1 font-medium transition-colors duration-150 ease-unslop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                                    rankMode === "impact"
                                      ? "bg-raised text-fg"
                                      : "text-fg-muted hover:text-fg"
                                  }`}
                                >
                                  By impact
                                </button>
                              </div>
                              {row.constituentDetails.length > 5 && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => toggleTop10(row.name)}
                                >
                                  {showTop10BySector.has(row.name) ? "Show top 5" : "Show top 10"}
                                </Button>
                              )}
                            </div>
                          </div>

                          <div className="overflow-x-auto rounded-lg border border-hairline bg-surface">
                            <table className="min-w-full text-xs">
                              <thead>
                                <tr className="border-b border-hairline bg-raised/60 text-fg-muted">
                                  <th className="px-3 py-2 text-left font-medium">Ticker</th>
                                  <th className="px-3 py-2 text-right font-medium">
                                    Index weight
                                  </th>
                                  <th className="px-3 py-2 text-right font-medium">
                                    Market cap
                                  </th>
                                  <th className="px-3 py-2 text-right font-medium">
                                    Period return
                                  </th>
                                  <th className="px-3 py-2 text-right font-medium">
                                    Sector impact
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {drivers.map((item) => (
                                  <tr
                                    key={item.ticker}
                                    className="border-b border-hairline last:border-b-0 hover:bg-raised/40"
                                  >
                                    <td className="px-3 py-2">
                                      <button
                                        type="button"
                                        onClick={() => onSelectTicker?.(item.ticker)}
                                        className="font-mono font-medium text-fg underline decoration-hairline underline-offset-2 transition-colors duration-150 ease-unslop hover:text-accent hover:decoration-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-sm"
                                      >
                                        {item.ticker}
                                      </button>
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums text-fg">
                                      {(item.weight * 100).toFixed(1)}%
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums text-fg-secondary">
                                      {formatMarketCapTrillion(item.market_cap)}
                                    </td>
                                    <td
                                      className={`px-3 py-2 text-right font-mono tabular-nums ${signedToneClass(item.period_return)}`}
                                    >
                                      {percentCell(item.period_return ?? null, true)}
                                    </td>
                                    <td
                                      className={`px-3 py-2 text-right font-mono tabular-nums ${signedToneClass(item.return_contribution)}`}
                                    >
                                      {signedPointsCell(item.return_contribution)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-fg-muted">
        A sector needs at least 3 constituents to publish an index; thinner sectors are greyed
        and cannot be sent. (-n) marks constituents dropped by the default adjustment checks.
      </p>
      {rows.some((row) => row.capOff) && (
        <p className="text-xs text-fg-muted">
          cap off: the single-stock cap could not be applied (a 15% cap needs at least 7
          constituents), so those sectors are shown with uncapped weights.
        </p>
      )}
    </Card>
  );
}
