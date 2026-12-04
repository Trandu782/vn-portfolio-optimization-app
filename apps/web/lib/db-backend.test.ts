import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import {
  dbBackendFetchInit,
  dbBackendHeaders,
  getActiveDbBackend,
  sanitizeDbBackend,
  setActiveDbBackend,
  shortBackendLabel,
  subscribeDbBackendChange,
} from "./db-backend.ts";

afterEach(() => {
  setActiveDbBackend("default");
});

test("sanitizeDbBackend accepts known ids and falls back to default", () => {
  assert.equal(sanitizeDbBackend("cloudflare_r2"), "cloudflare_r2");
  assert.equal(sanitizeDbBackend("SUPABASE"), "supabase");
  assert.equal(sanitizeDbBackend("local"), "local");
  assert.equal(sanitizeDbBackend("default"), "default");
  assert.equal(sanitizeDbBackend("unknown_db"), "default");
  assert.equal(sanitizeDbBackend(null), "default");
  assert.equal(sanitizeDbBackend(42), "default");
});

test("dbBackendHeaders and dbBackendFetchInit omit header for default and set it when explicit", () => {
  assert.equal(getActiveDbBackend(), "default");
  assert.deepEqual(dbBackendHeaders(), {});
  assert.deepEqual(dbBackendFetchInit(), {});

  setActiveDbBackend("supabase");
  assert.equal(getActiveDbBackend(), "supabase");
  assert.deepEqual(dbBackendHeaders(), { "X-Database-Backend": "supabase" });
  assert.deepEqual(dbBackendFetchInit(), { cache: "no-store" });

  setActiveDbBackend("cloudflare_r2");
  assert.deepEqual(dbBackendHeaders(), { "X-Database-Backend": "cloudflare_r2" });
  assert.deepEqual(dbBackendFetchInit(), { cache: "no-store" });
});

test("subscribeDbBackendChange notifies listeners on changes and supports unsubscribe", () => {
  const seen: string[] = [];
  const unsubscribe = subscribeDbBackendChange((next) => {
    seen.push(next);
  });

  setActiveDbBackend("supabase");
  // Same value should not re-notify
  setActiveDbBackend("supabase");
  setActiveDbBackend("cloudflare_r2");
  unsubscribe();
  setActiveDbBackend("default");

  assert.deepEqual(seen, ["supabase", "cloudflare_r2"]);
});

test("shortBackendLabel formats known backend ids cleanly", () => {
  assert.equal(shortBackendLabel("cloudflare_r2"), "R2");
  assert.equal(shortBackendLabel("supabase"), "Supabase");
  assert.equal(shortBackendLabel("local"), "Local");
  assert.equal(shortBackendLabel(null), "");
});
