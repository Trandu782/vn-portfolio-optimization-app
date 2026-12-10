"use client";

import { useMemo, useState } from "react";

import {
  tableBodyCellClass,
  tableHeaderCellClass,
  tableHeaderRowClass,
  tableRowHoverClass,
} from "@/components/ui/Field";
import { XIcon } from "@/components/ui/Icons";
import type { PriceRangeResponse } from "@/lib/api";
import {
  formatRangePrice,
  formatSignedPctValue,
  priceStatusStyle,
  sortPriceRangeItems,
  type PriceRangeSortKey,
} from "@/lib/price-range";

import { InfoTip } from "./InfoTip";
import { PriceRangeBar } from "./PriceRangeBar";

const WINDOW_COLS = [
  { key: "1d" as const, label: "1D", sortKey: null },
  { key: "1w" as const, label: "1W (5D)", sortKey: null },
  { key: "1m" as const, label: "1M (21D)", sortKey: null },
  { key: "1y" as const, label: "1Y (52W)", sortKey: "position_1y" as PriceRangeSortKey },
];

export function PriceRangeTable({
  data,
  loading,
  error,
  onOpenDetail,
  onRemoveSymbol,
}: {
  data: PriceRangeResponse | null;
  loading: boolean;
  error: string | null;
  onOpenDetail: (code: string) => void;
  onRemoveSymbol: (code: string) => void;
}) {
  const [sortBy, setSortBy] = useState<PriceRangeSortKey>("position_1y");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const items = useMemo(() => data?.items ?? [], [data]);
  const missing = useMemo(() => data?.missing ?? [], [data]);
  const sortedItems = useMemo(
    () => sortPriceRangeItems(items, sortBy, sortDir),
    [items, sortBy, sortDir],
  );

  function handleSort(key: PriceRangeSortKey) {
    if (sortBy === key) {
      setSortDir((current) => (current === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(key);
      setSortDir(key === "symbol" ? "asc" : "desc");
    }
  }

  function renderSortButton(key: PriceRangeSortKey, label: string) {
    const active = sortBy === key;
    return (
      <button
        type="button"
        onClick={() => handleSort(key)}
        className="inline-flex items-center gap-1 font-medium text-fg-secondary hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span>{label}</span>
        {active ? (
          <span aria-hidden="true">{sortDir === "desc" ? "\u2193" : "\u2191"}</span>
        ) : null}
      </button>
    );
  }

  return (
    <section className="space-y-2.5 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-secondary">
            Price range
          </h3>
          <InfoTip text="Trailing 1D, 1W (5 sessions), 1M (21 sessions), and 1Y (252 sessions) adjusted price ranges anchored at each ticker's latest session, independent of the chart timeframe above. 1D uses Vietnam exchange colors (purple ceiling, green up, amber reference, red down, cyan floor) with a tick for the prior close." />
        </div>
        <span className="font-mono text-xs text-fg-muted">
          {data?.as_of ? `As of ${data.as_of}` : ""}
          {loading ? " \u00b7 updating\u2026" : ""}
        </span>
      </div>

      {error ? (
        <p className="rounded-md border border-negative/30 bg-negative/10 px-3 py-2 text-xs text-negative">
          {error}
        </p>
      ) : loading && !data ? (
        <p className="text-xs text-fg-muted">Loading price ranges&hellip;</p>
      ) : items.length === 0 && missing.length === 0 ? null : (
        <>
          {items.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-hairline">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className={tableHeaderRowClass}>
                    <th className={`${tableHeaderCellClass} sticky left-0 z-10 bg-surface`}>
                      {renderSortButton("symbol", "Ticker")}
                    </th>
                    <th className={`${tableHeaderCellClass} text-right`}>
                      {renderSortButton("latest_close", "Latest close")}
                    </th>
                    <th className={`${tableHeaderCellClass} text-right`}>
                      {renderSortButton("change_1d_pct", "1D %")}
                    </th>
                    {WINDOW_COLS.map((col) => (
                      <th key={col.key} className={`${tableHeaderCellClass} text-center`}>
                        {col.sortKey ? renderSortButton(col.sortKey, col.label) : col.label}
                      </th>
                    ))}
                    <th className={`${tableHeaderCellClass} text-right`}>Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {sortedItems.map((item) => {
                    const status = priceStatusStyle(item.price_status);
                    return (
                      <tr key={item.symbol} className={tableRowHoverClass}>
                        <td
                          className={`${tableBodyCellClass} sticky left-0 z-10 bg-surface font-mono font-medium text-fg`}
                        >
                          <div className="flex items-center gap-2">
                            <span>{item.symbol}</span>
                            <button
                              type="button"
                              onClick={() => onOpenDetail(item.symbol)}
                              className="font-sans text-[11px] font-normal text-accent-ink hover:underline"
                            >
                              Details
                            </button>
                          </div>
                        </td>
                        <td
                          className={`${tableBodyCellClass} text-right font-mono tabular-nums text-fg`}
                        >
                          {formatRangePrice(item.latest_close, { withUnit: false })}
                        </td>
                        <td
                          className={`${tableBodyCellClass} text-right font-mono font-medium tabular-nums`}
                          style={{ color: status.textColor }}
                        >
                          {formatSignedPctValue(item.change_1d_pct)}
                        </td>
                        {WINDOW_COLS.map((col) => (
                          <td
                            key={col.key}
                            className={`${tableBodyCellClass} text-center`}
                          >
                            <PriceRangeBar
                              symbol={item.symbol}
                              windowLabel={col.label}
                              window={item.windows?.[col.key]}
                              is1D={col.key === "1d"}
                              priceStatus={item.price_status}
                              refPrice={item.ref_price}
                              ceilingPrice={item.ceiling_price}
                              floorPrice={item.floor_price}
                            />
                          </td>
                        ))}
                        <td className={`${tableBodyCellClass} text-right`}>
                          <button
                            type="button"
                            onClick={() => onRemoveSymbol(item.symbol)}
                            aria-label={`Remove ${item.symbol}`}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-fg-muted transition-colors duration-150 ease-unslop hover:bg-raised hover:text-negative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            <XIcon size={12} />
                            Remove
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {missing.length > 0 && (
            <p className="text-xs text-fg-muted">
              No price history stored for:{" "}
              <span className="font-mono">{missing.join(", ")}</span>
            </p>
          )}
        </>
      )}
    </section>
  );
}
