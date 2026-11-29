"use client";

import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/Icons";
import { type BacktestMethodId, METHOD_DETAILS } from "@/lib/backtest/glossary";

export function MethodDetailDropdown({
  methodId,
  open,
  onToggle,
}: {
  methodId: BacktestMethodId;
  open: boolean;
  onToggle: () => void;
}) {
  const detail = METHOD_DETAILS[methodId];

  return (
    <div className="space-y-2.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="backtest-method-detail-panel"
        onClick={onToggle}
        className="flex items-center gap-1.5 rounded-sm text-sm font-medium text-accent-ink transition-colors duration-150 ease-unslop hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span>{open ? "Hide detail" : "Detail: How this test works"}</span>
        {open ? <ChevronUpIcon size={15} /> : <ChevronDownIcon size={15} />}
      </button>

      {open && (
        <div
          id="backtest-method-detail-panel"
          className="space-y-3 rounded-lg border border-hairline bg-surface p-4 text-sm"
        >
          <h3 className="font-medium text-fg">{detail.title}</h3>

          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-fg-muted">
              Purpose
            </p>
            <p className="leading-relaxed text-fg-secondary">{detail.purpose}</p>
          </div>

          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-fg-muted">
              How to use
            </p>
            <p className="leading-relaxed text-fg-secondary">{detail.usage}</p>
          </div>

          <div className="space-y-1 rounded-md border border-hairline bg-raised/60 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-fg-muted">
              Simple example
            </p>
            <p className="leading-relaxed text-fg-secondary">{detail.example}</p>
          </div>
        </div>
      )}
    </div>
  );
}
