import assert from "node:assert/strict";
import { test } from "node:test";

import { extractApiErrorDetail, readApiErrorDetail } from "./api-error.ts";

test("returns a string detail as-is", () => {
  assert.equal(
    extractApiErrorDetail({ detail: "provide at least one symbol" }, 422),
    "provide at least one symbol",
  );
});

test("formats a FastAPI validation error array", () => {
  const body = {
    detail: [
      { loc: ["body", "start"], msg: "Field required", type: "missing" },
      { loc: ["body", "weights", "AAA"], msg: "Input should be a finite number" },
      { msg: "no location" },
      { loc: ["body"], msg: "" },
      null,
      "junk",
    ],
  };
  assert.equal(
    extractApiErrorDetail(body, 422),
    "body.start: Field required; body.weights.AAA: Input should be a finite number; no location",
  );
});

test("falls back to the status message for unusable bodies", () => {
  for (const body of [null, undefined, "oops", 42, [], {}, { detail: "" }, { detail: "  " },
    { detail: [] }, { detail: [{ loc: ["x"] }] }, { detail: { nested: true } }]) {
    assert.equal(extractApiErrorDetail(body, 500), "API responded with 500");
  }
});

test("readApiErrorDetail handles JSON and non-JSON responses", async () => {
  const json = new Response(JSON.stringify({ detail: "bad weights" }), { status: 422 });
  assert.equal(await readApiErrorDetail(json), "bad weights");
  const text = new Response("Internal Server Error", { status: 502 });
  assert.equal(await readApiErrorDetail(text), "API responded with 502");
});
