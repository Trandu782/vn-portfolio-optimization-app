"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { ChevronDownIcon } from "@/components/ui/Icons";
import { fetchDataFreshness, type DataFreshness } from "@/lib/api";
import { useAppStore } from "@/lib/app-store-context";
import {
  shortBackendLabel,
  subscribeDbBackendChange,
  type DbBackendPreference,
} from "@/lib/db-backend";

/**
 * Global badge showing the latest stored price date and the provider that owns the
 * freshest bar, sourced from GET /api/v1/data/freshness.
 *
 * When 2+ database backends are configured on the server, the badge becomes a
 * compact quick-switcher popover so you can compare backends side-by-side from any page.
 */
export function DataFreshnessBadge() {
  const { dbBackend, dbBackends, activeDbBackend, setDbBackend, refreshDbBackends } =
    useAppStore();
  const [freshness, setFreshness] = useState<DataFreshness | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const loadFreshness = useCallback(() => {
    let active = true;
    fetchDataFreshness()
      .then((data) => {
        if (active) {
          setFreshness(data);
          setError(false);
          refreshDbBackends();
        }
      })
      .catch(() => {
        if (active) {
          setError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [refreshDbBackends]);

  useEffect(() => {
    const cancel = loadFreshness();
    const unsub = subscribeDbBackendChange(() => {
      loadFreshness();
    });
    return () => {
      cancel();
      unsub();
    };
  }, [dbBackend, loadFreshness]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const backends = dbBackends?.backends ?? [];
  const multiBackend = backends.length >= 2;
  const effectiveBackend = freshness?.backend ?? activeDbBackend;
  const backendTag = shortBackendLabel(effectiveBackend);

  let dotClass = "bg-fg-muted";
  let label = "syncing";
  let title = "Checking data freshness";

  if (error) {
    label = backendTag ? `${backendTag} · offline` : "offline";
    title = "Data freshness is unavailable";
  } else if (freshness) {
    const down = freshness.providers.filter((status) => !status.healthy);
    const active = freshness.primary ?? "cached";
    const latest = freshness.latest_date ?? "no data";
    const warningText = down
      .map((status) => `${status.id} down (${status.last_error_type ?? "unknown"})`)
      .join("; ");
    const parts = [
      backendTag && effectiveBackend !== "local" ? backendTag : "",
      active,
      latest,
      down.length > 0 ? `failover: ${down.map((status) => status.id).join(", ")}` : "",
    ].filter(Boolean);
    label = parts.join(" · ");
    title = [
      effectiveBackend ? `Database: ${effectiveBackend}` : "",
      freshness.snapshot_version ? `Snapshot: ${freshness.snapshot_version}` : "",
      `Source of freshest prices: ${active}`,
      `Latest stored price date across all tickers: ${latest}`,
      freshness.stale ? "Prices may be stale" : "Prices are current",
      warningText ? `Failover: ${warningText}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const needsAttention = freshness.primary === null || freshness.stale || down.length > 0;
    dotClass = needsAttention ? "bg-warn" : "bg-positive";
  }

  const badgeClasses =
    "inline-flex items-center gap-2 rounded-md border border-hairline bg-surface px-2.5 py-1 font-mono text-xs tabular-nums text-fg-secondary";

  if (!multiBackend) {
    return (
      <span title={title} className={badgeClasses}>
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
        <span className="whitespace-nowrap">{label}</span>
      </span>
    );
  }

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        title={title}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((prev) => !prev)}
        className={`${badgeClasses} cursor-pointer transition-colors duration-150 ease-unslop hover:border-strong hover:bg-raised hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
      >
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
        <span className="whitespace-nowrap">{label}</span>
        <ChevronDownIcon size={12} className="shrink-0 opacity-70" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Database backend switcher"
          className="absolute right-0 z-40 mt-2 w-64 rounded-lg border border-strong bg-surface p-2 text-xs shadow-lg"
        >
          <div className="px-2 py-1 text-[11px] font-medium tracking-wide text-fg-muted uppercase">
            Database backend
          </div>
          <div className="mt-1 space-y-1">
            {backends.map((option) => {
              const isSelected =
                dbBackend === option.id ||
                (dbBackend === "default" && dbBackends?.default_backend === option.id);
              return (
                <button
                  key={option.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isSelected}
                  onClick={() => {
                    setDbBackend(option.id as DbBackendPreference);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left transition-colors duration-150 ease-unslop ${
                    isSelected
                      ? "bg-accent/15 font-medium text-fg"
                      : "text-fg-secondary hover:bg-raised hover:text-fg"
                  }`}
                >
                  <span>
                    <span className="block">{option.label}</span>
                    {option.snapshot_version && (
                      <span className="block font-mono text-[11px] text-fg-muted">
                        {option.snapshot_version}
                      </span>
                    )}
                  </span>
                  <span className="font-mono text-[11px] text-fg-muted">
                    {isSelected ? "Active" : option.read_only ? "RO" : "RW"}
                  </span>
                </button>
              );
            })}
            {dbBackend !== "default" && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setDbBackend("default");
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-fg-muted transition-colors duration-150 ease-unslop hover:bg-raised hover:text-fg"
              >
                <span>Use server default ({shortBackendLabel(dbBackends?.default_backend)})</span>
              </button>
            )}
          </div>
          <div className="mt-2 border-t border-hairline pt-1.5">
            <Link
              href="/settings"
              onClick={() => setOpen(false)}
              className="block rounded-md px-2.5 py-1.5 text-fg-secondary transition-colors duration-150 ease-unslop hover:bg-raised hover:text-fg"
            >
              Diagnostics &amp; settings &rarr;
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
