"use client";

import { useState } from "react";

import type { PeerVariant } from "@/lib/api";
import { useAppStore } from "@/lib/app-store-context";

import { Disclaimer } from "./Disclaimer";
import { FinancialStatementsDetail } from "./FinancialStatementsDetail";
import { FundamentalsControls } from "./FundamentalsControls";
import { FundamentalsDetail } from "./FundamentalsDetail";

type FundamentalsCategory = "ratios" | "statements";

const SUBCATEGORIES: ReadonlyArray<{ id: FundamentalsCategory; label: string }> = [
  { id: "ratios", label: "Financial ratios" },
  { id: "statements", label: "Financial statements" },
];

export function FundamentalsAnalysis() {
  const { v2Filter } = useAppStore();
  const [symbol, setSymbol] = useState<string | null>(null);
  const [peerVariant, setPeerVariant] = useState<PeerVariant>("all");
  const [category, setCategory] = useState<FundamentalsCategory>("ratios");

  return (
    <section className="space-y-6">
      <p className="max-w-3xl text-sm leading-6 text-fg-secondary">
        Inspect a ticker&apos;s financial ratios against its ICB level-2 sector peers or
        review its annual and quarterly Income Statement, Balance Sheet, and Cash Flow.
        Financials are only compared with their own group.
      </p>

      <div className="space-y-3">
        <FundamentalsControls
          symbol={symbol}
          peerVariant={peerVariant}
          showPeerSet={category === "ratios"}
          onSymbol={setSymbol}
          onPeerVariant={setPeerVariant}
        />

        <div
          role="tablist"
          aria-label="Fundamentals view"
          className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-hairline bg-raised p-1"
        >
          {SUBCATEGORIES.map((tab) => {
            const active = tab.id === category;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(tab.id)}
                className={`min-h-[36px] rounded-md px-3.5 text-xs font-medium transition-colors duration-150 ease-unslop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:min-h-[32px] ${
                  active
                    ? "border border-hairline bg-surface text-fg"
                    : "border border-transparent text-fg-secondary hover:text-fg"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {category === "ratios" ? (
        <FundamentalsDetail
          symbol={symbol}
          peerVariant={peerVariant}
          preset={v2Filter.preset}
        />
      ) : (
        <FinancialStatementsDetail symbol={symbol} />
      )}

      <Disclaimer context="Fundamentals analysis" verb="is" />
    </section>
  );
}
