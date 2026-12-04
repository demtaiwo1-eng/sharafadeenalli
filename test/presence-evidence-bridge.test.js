const test = require("node:test");
const assert = require("node:assert/strict");
const { createPresenceEvidenceBridgeRouter } = require("../src/analytics/presence-evidence-bridge");

function makeRouter(pool) {
  let handler;
  const express = { Router: () => ({ post: (path, fn) => { assert.equal(path, "/from-editorial"); handler = fn; } }) };
  return { handler: () => handler, router: createPresenceEvidenceBridgeRouter({ express, pool }) };
}
function response() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
}
function makePool(sample, calls) {
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes("INSERT INTO presence_kpi_evidence")) {
        return { rows: [{
          id: "evidence-1", criterionKey: params[0], numerator: params[1],
          denominator: params[2], evidenceUrl: params[3],
          verificationStatus: params[8], evaluatedAt: params[5]
        }] };
      }
      return { rows: [] };
    },
    release() {}
  };
  return {
    async query(sql) {
      if (sql.includes("SELECT freshness_days")) return { rowCount: 1, rows: [{ freshness_days: 30 }] };
      return { rows: [sample] };
    },
    async connect() { return client; }
  };
}

test("automatic bridge rejects unsupported criteria", async () => {
  const pool = { query: async () => { throw new Error("must not query"); } };
  const { handler } = makeRouter(pool);
  const res = response();
  await handler()({ body: { criterionKey: "official_site_reachability" } }, res, error => { throw error; });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, "unsupported_presence_kpi_criterion");
});

test("automatic bridge records PASS from API-calculated structural counts", async () => {
  const calls = [];
  const pool = makePool({
    denominator: 5, has_public_url: 4, has_attributed_content: 3,
    has_subject_and_oyo_context: 2, representative_url: "https://public.example/source/1",
    sources: [{ postId: 1, url: "https://public.example/source/1" }]
  }, calls);
  const { handler } = makeRouter(pool);
  const res = response();
  await handler()({ body: { criterionKey: "verified_public_updates", numerator: 999, denominator: 1 } }, res, error => { throw error; });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.evidence.verificationStatus, "auto_pass");
  assert.equal(res.body.evidence.numerator, 4);
  assert.equal(res.body.evidence.denominator, 5);
  assert.equal(res.body.sample.passed, true);
  const insert = calls.find(call => call.sql.includes("INSERT INTO presence_kpi_evidence"));
  assert.equal(insert.params[1], 4);
  assert.equal(insert.params[2], 5);
  assert.ok(calls.some(call => call.sql === "COMMIT"));
  assert.ok(calls.some(call => call.sql.includes("INSERT INTO presence_kpi_audit") && call.params[1] === "auto_pass"));
});

test("automatic bridge records FAIL below the 75 percent threshold", async () => {
  const calls = [];
  const pool = makePool({
    denominator: 5, has_public_url: 3, has_attributed_content: 2,
    has_subject_and_oyo_context: 1, representative_url: "https://public.example/source/1",
    sources: [{ postId: 1, url: "https://public.example/source/1" }]
  }, calls);
  const { handler } = makeRouter(pool);
  const res = response();
  await handler()({ body: { criterionKey: "verified_public_updates" } }, res, error => { throw error; });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.evidence.verificationStatus, "auto_fail");
  assert.equal(res.body.sample.passed, false);
  assert.ok(calls.some(call => call.sql.includes("INSERT INTO presence_kpi_audit") && call.params[1] === "auto_fail"));
});

test("automatic bridge refuses an empty reporting period", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("SELECT freshness_days")) return { rowCount: 1, rows: [{ freshness_days: 30 }] };
      return { rows: [{ denominator: 0, has_public_url: 0, has_attributed_content: 0,
        has_subject_and_oyo_context: 0, representative_url: null, sources: [] }] };
    }
  };
  const { handler } = makeRouter(pool);
  const res = response();
  await handler()({ body: { criterionKey: "verified_public_updates" } }, res, error => { throw error; });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error, "no_recent_public_sample");
});


test("public activity denominator includes only subject-matched records", async () => {
  const calls = [];
  const pool = makePool({
    denominator: 37, has_public_url: 37, has_attributed_content: 34,
    subject_denominator: 4, has_subject_and_oyo_context: 3,
    representative_url: "https://public.example/oyo-report",
    representative_subject_url: "https://public.example/subject-post",
    sources: [
      { postId: 1, url: "https://public.example/subject-post", subjectMatch: true },
      { postId: 2, url: "https://public.example/unrelated-oyo-post", subjectMatch: false }
    ]
  }, calls);
  const { handler } = makeRouter(pool);
  const res = response();
  await handler()({ body: { criterionKey: "public_activity_evidence" } }, res, error => { throw error; });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.evidence.numerator, 3);
  assert.equal(res.body.evidence.denominator, 4);
  assert.equal(res.body.evidence.verificationStatus, "auto_pass");
  assert.equal(res.body.sample.totalCollectedPosts, 37);
  assert.equal(res.body.sample.subjectMatchedPosts, 4);
  assert.equal(res.body.sample.denominatorScope, "subject-matched posts only");
  const insert = calls.find(call => call.sql.includes("INSERT INTO presence_kpi_evidence"));
  assert.equal(insert.params[2], 4);
  assert.equal(insert.params[3], "https://public.example/subject-post");
});
