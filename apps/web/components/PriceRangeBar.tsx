"use client";

import { useState, type FocusEvent, type MouseEvent } from "react";

import { TooltipBox } from "@/components/charts/TooltipBox";
import type { PriceRangeWindow, PriceStatus } from "@/lib/api";
import {
  computeMarkerPercent,
  computeRefMarkerPercent,
  formatRangePositionPct,
  formatRangePrice,
  priceStatusStyle,
} from "@/lib/price-range";

export function PriceRangeBar({
  symbol,
  windowLabel,
  window,
  is1D = false,
  priceStatus,
  refPrice,
  ceilingPrice,
  floorPrice,
}: {
  symbol: string;
  windowLabel: string;
  window: PriceRangeWindow | undefined;
  is1D?: boolean;
  priceStatus?: PriceStatus | null;
  refPrice?: number | null;
  ceilingPrice?: number | null;
  floorPrice?: number | null;
}) {
  const [tooltipPos, setTooltipPos] = useState<{ left: number; top: number } | null>(
    null,
  );

  if (!window) {
    return <span className="font-mono text-xs text-fg-muted">&mdash;</span>;
  }

  const markerPct = computeMarkerPercent(window);
  const refPct = is1D ? computeRefMarkerPercent(window, refPrice) : null;
  const statusStyle = is1D ? priceStatusStyle(priceStatus) : null;
  const markerColor = statusStyle ? statusStyle.markerColor : "var(--accent)";
  const shortHistory = window.sessions_used < window.window_sessions;

  function openTooltip(target: HTMLElement) {
    const rect = target.getBoundingClientRect();
    const tooltipWidth = 236;
    const viewportW = typeof globalThis.window !== "undefined" ? globalThis.window.innerWidth : 1024;
    const left = Math.min(
      Math.max(8, rect.left + rect.width / 2 - tooltipWidth / 2),
      Math.max(8, viewportW - tooltipWidth - 8),
    );
    const top = Math.max(8, rect.top - 8);
    setTooltipPos({ left, top });
  }

  function handleMouseEnter(event: MouseEvent<HTMLDivElement>) {
    openTooltip(event.currentTarget);
  }

  function handleFocus(event: FocusEvent<HTMLDivElement>) {
    openTooltip(event.currentTarget);
  }

  function handleClose() {
    setTooltipPos(null);
  }

  const ariaLabel = `${symbol} ${windowLabel} range: low ${formatRangePrice(
    window.low,
  )}, high ${formatRangePrice(window.high)}, close ${formatRangePrice(
    window.close,
  )}, position ${formatRangePositionPct(window)}`;

  return (
    <div className="inline-flex items-center gap-1.5">
      <div
        role="img"
        tabIndex={0}
        aria-label={ariaLabel}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleClose}
        onFocus={handleFocus}
        onBlur={handleClose}
        className="relative flex h-5 w-20 cursor-default items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded sm:w-24"
      >
        {/* Range track */}
        <div className="relative h-1.5 w-full rounded-full border border-hairline bg-raised">
          {/* Reference price tick for 1D */}
          {refPct !== null && (
            <span
              className="absolute top-1/2 h-3 w-[1.5px] -translate-x-1/2 -translate-y-1/2 bg-fg-muted/75"
              style={{ left: `${refPct}%` }}
              aria-hidden="true"
            />
          )}
          {/* Close marker */}
          <span
            className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-surface shadow-sm"
            style={{
              left: `${markerPct}%`,
              backgroundColor: markerColor,
            }}
            aria-hidden="true"
          />
        </div>
      </div>

      {shortHistory && (
        <span
          className="font-mono text-[10px] text-fg-muted"
          title={`Computed over ${window.sessions_used} of ${window.window_sessions} sessions`}
        >
          {window.sessions_used}d
        </span>
      )}

      {tooltipPos && (
        <div
          className="pointer-events-none fixed z-50 w-[236px] -translate-y-full"
          style={{ left: tooltipPos.left, top: tooltipPos.top }}
        >
          <TooltipBox className="space-y-1">
            <div className="flex items-center justify-between gap-2 border-b border-hairline pb-1">
              <span className="font-mono font-medium text-fg">
                {symbol} &middot; {windowLabel}
              </span>
              <span className="font-mono text-[11px] text-fg-muted">
                {window.start_date === window.end_date
                  ? window.end_date
                  : `${window.start_date} \u2013 ${window.end_date}`}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 font-mono tabular-nums text-[11px]">
              <dt className="font-sans text-fg-secondary">Latest close</dt>
              <dd className="text-right text-fg">{formatRangePrice(window.close)}</dd>
              <dt className="font-sans text-fg-secondary">Low</dt>
              <dd className="text-right text-fg">{formatRangePrice(window.low)}</dd>
              <dt className="font-sans text-fg-secondary">High</dt>
              <dd className="text-right text-fg">{formatRangePrice(window.high)}</dd>
              <dt className="font-sans text-fg-secondary">% above low</dt>
              <dd className="text-right text-positive">
                +{window.pct_above_low.toFixed(1)}%
              </dd>
              <dt className="font-sans text-fg-secondary">% below high</dt>
              <dd className="text-right text-negative">
                -{window.pct_below_high.toFixed(1)}%
              </dd>
              <dt className="font-sans text-fg-secondary">Position</dt>
              <dd className="text-right text-fg">{formatRangePositionPct(window)}</dd>
              {is1D && (
                <>
                  <dt className="font-sans text-fg-secondary">Reference</dt>
                  <dd className="text-right text-fg">{formatRangePrice(refPrice)}</dd>
                  <dt className="font-sans text-fg-secondary">Ceiling</dt>
                  <dd className="text-right text-[#a855f7]">
                    {formatRangePrice(ceilingPrice)}
                  </dd>
                  <dt className="font-sans text-fg-secondary">Floor</dt>
                  <dd className="text-right text-[#06b6d4]">
                    {formatRangePrice(floorPrice)}
                  </dd>
                </>
              )}
            </dl>
            {shortHistory && (
              <p className="pt-0.5 text-[11px] text-fg-muted">
                Using {window.sessions_used} of {window.window_sessions} sessions.
              </p>
            )}
          </TooltipBox>
        </div>
      )}
    </div>
  );
}
