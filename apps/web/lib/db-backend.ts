/**
 * Client-side database backend preference (``"default"`` | ``"cloudflare_r2"`` |
 * ``"supabase"`` | ``"local"``).
 *
 * Pure non-React module so ``lib/api.ts`` and ``lib/backtest/client.ts`` can
 * read the active backend synchronously without importing React. Persistence
 * lives in ``app-store.ts``.
 */

export type DbBackendPreference = "default" | "cloudflare_r2" | "supabase" | "local";

const KNOWN_BACKENDS = new Set<string>(["default", "cloudflare_r2", "supabase", "local"]);

let activeBackend: DbBackendPreference = "default";
const listeners = new Set<(next: DbBackendPreference) => void>();

/** Coerce a persisted or arbitrary value into a valid :type:`DbBackendPreference`. */
export function sanitizeDbBackend(value: unknown): DbBackendPreference {
  if (typeof value !== "string") {
    return "default";
  }
  const normalized = value.trim().toLowerCase();
  return KNOWN_BACKENDS.has(normalized) ? (normalized as DbBackendPreference) : "default";
}

/** Return the active database backend preference synchronously. */
export function getActiveDbBackend(): DbBackendPreference {
  return activeBackend;
}

/** Update the active database backend preference and notify subscribers on change. */
export function setActiveDbBackend(next: DbBackendPreference): void {
  const normalized = sanitizeDbBackend(next);
  if (normalized === activeBackend) {
    return;
  }
  activeBackend = normalized;
  for (const listener of listeners) {
    listener(normalized);
  }
}

/** Return ``X-Database-Backend`` header when an explicit backend is selected. */
export function dbBackendHeaders(): Record<string, string> {
  return activeBackend === "default" ? {} : { "X-Database-Backend": activeBackend };
}

/** Disable browser HTTP caching when an explicit backend override is selected. */
export function dbBackendFetchInit(): { cache?: "no-store" } {
  return activeBackend === "default" ? {} : { cache: "no-store" };
}

/** Subscribe to synchronous changes in the active database backend preference. */
export function subscribeDbBackendChange(
  listener: (next: DbBackendPreference) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Compact badge label for a backend identifier. */
export function shortBackendLabel(id: string | null | undefined): string {
  switch ((id ?? "").trim().toLowerCase()) {
    case "cloudflare_r2":
      return "R2";
    case "supabase":
      return "Supabase";
    case "local":
      return "Local";
    default:
      return id?.trim() ?? "";
  }
}
