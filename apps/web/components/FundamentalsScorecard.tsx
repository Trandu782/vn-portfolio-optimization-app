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
}: {
  groups: RatioCategoryGroup[];
}) {
  if (groups.length === 0) {
    return null;
  }
  return (
    <section className="space-y-4">
      <h2 className="flex items-center text-base font-medium text-fg">
        <span>Scorecard</span>
        <InfoTip text="Each card groups one ratio category. Green is better than the sector median, red is worse, amber is in line (within 10%), and neutral marks valuation and structural ratios." />
      </h2>
      <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {groups.map((group) => (
          <Card key={group.category} compact>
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
                return (
                  <li key={ratio.ratio} className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-fg-secondary">{ratio.label}</span>
                    <span className="flex shrink-0 items-center gap-3">
                      <span
                        className={`font-mono font-medium tabular-nums whitespace-nowrap ${valueTone}`}
                      >
                        {value}
                      </span>
                      {verdict === "insufficient_peers" ? (
                        <span
                          title={verdictLabel(verdict)}
                          className={`rounded-md px-2 py-0.5 font-mono text-xs whitespace-nowrap ${TONE_CHIP_CLASS.warn}`}
                        >
                          N &lt; 5
                        </span>
                      ) : (
                        <span
                          title={verdictLabel(verdict)}
                          className="w-12 text-right font-mono text-xs text-fg-muted whitespace-nowrap"
                        >
                          {statusLabel(verdict)}
                        </span>
                      )}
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
