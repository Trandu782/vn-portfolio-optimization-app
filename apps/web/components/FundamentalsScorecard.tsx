"use client";

import { Card } from "@/components/ui/Card";
import {
  classifyRatio,
  ratioDisplayValue,
  TONE_CHIP_CLASS,
  TONE_TEXT_CLASS,
  verdictLabel,
  verdictTone,
  type RatioCategoryGroup,
} from "@/lib/fundamentals";

import { InfoTip } from "./InfoTip";

export function FundamentalsScorecard({
  groups,
  layout = "page",
}: {
  groups: RatioCategoryGroup[];
  layout?: "page" | "drawer";
}) {
  if (groups.length === 0) {
    return null;
  }
  const gridClass =
    layout === "drawer"
      ? "grid grid-cols-1 items-start gap-4 sm:grid-cols-2"
      : "grid grid-cols-1 items-start gap-4 sm:grid-cols-2 lg:grid-cols-3";

  return (
    <section className="space-y-4">
      <h2 className="flex items-center text-base font-medium text-fg">
        <span>Scorecard</span>
        <InfoTip text="Each card groups one ratio category. Green is better than the sector median, red is worse, amber is in line (within 10%), and neutral marks valuation and structural ratios." />
      </h2>
      <div className={gridClass}>
        {groups.map((group) => (
          <Card key={group.category} compact className="overflow-hidden">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-medium text-fg">{group.categoryLabel}</h3>
              <span className="font-mono text-xs tabular-nums text-fg-muted">
                {group.ratios.length}
              </span>
            </div>
            <ul className="mt-3 space-y-2">
              {group.ratios.map((ratio) => {
                const verdict = classifyRatio(ratio);
                const tone = verdictTone(verdict);
                const value = ratioDisplayValue(ratio);
                const valueTone =
                  verdict === "neutral" && value !== "n/m" ? "text-fg" : TONE_TEXT_CLASS[tone];
                const pillClass =
                  verdict === "insufficient_peers"
                    ? TONE_CHIP_CLASS.warn
                    : TONE_CHIP_CLASS[tone];
                return (
                  <li
                    key={ratio.ratio}
                    className="grid grid-cols-[minmax(0,1fr)_auto_4.75rem] items-center gap-x-2.5 text-xs sm:text-sm"
                  >
                    <span className="min-w-0 leading-snug text-fg-secondary">{ratio.label}</span>
                    <span
                      className={`text-right font-mono font-medium tabular-nums whitespace-nowrap ${valueTone}`}
                    >
                      {value}
                    </span>
                    <span
                      title={verdictLabel(verdict)}
                      className={`inline-flex w-full items-center justify-center rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium whitespace-nowrap ${pillClass}`}
                    >
                      {statusLabel(verdict)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>
        ))}
      </div>
    </section>
  );
}

function statusLabel(verdict: ReturnType<typeof classifyRatio>): string {
  switch (verdict) {
    case "better":
      return "better";
    case "similar":
      return "in line";
    case "worse":
      return "worse";
    case "neutral":
      return "neutral";
    default:
      return "n/m";
  }
}
