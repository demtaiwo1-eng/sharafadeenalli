const test = require("node:test");
const assert = require("node:assert/strict");
const { createPresenceEvidenceBridgeRouter } = require("../src/analytics/presence-evidence-bridge");

function makeRouter(pool) {
  let handler;
  const express = { Router: () => ({ post: (path, fn) => { assert.equal(path, "/from-editorial"); handler = fn; } }) };
  return { router: createPresenceEvidenceBridgeRouter({ express, pool }), handler: () => handler };
}
function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
}

test("editorial bridge rejects unsupported criteria without querying the database", async () => {
  const pool = { query: async () => { throw new Error("must not query"); } };
  const { handler } = makeRouter(pool);
  const res = response();
  await handler()({ body: { criterionKey: "official_site_reachability" } }, res, error => { throw error; });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, "unsupported_editorial_kpi_criterion");
});

test("editorial bridge creates pending evidence using API-calculated counts", async () => {
  const calls = [];
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes("INSERT INTO presence_kpi_evidence")) {
        return { rows: [{
          id: "evidence-1", criterionKey: params[0], numerator: params[1],
          denominator: params[2], evidenceUrl: params[3], verificationStatus: params[8]
        }] };
      }
      return { rows: [] };
    },
    release() {}
  };
  const pool = {
    async query(sql, params) {
      if (sql.includes("SELECT freshness_days")) return { rowCount: 1, rows: [{ freshness_days: 30 }] };
      return { rows: [{
        denominator: 5, verified_with_source: 4, attributed_and_reviewed: 2,
        subject_activity_verified: 1, representative_url: "https://public.example/source/1",
        sources: [{ postId: 1, url: "https://public.example/source/1", decision: "verified" }]
      }] };
    },
    async connect() { return client; }
  };
  const { handler } = makeRouter(pool);
  const res = response();
  await handler()({
    body: { criterionKey: "verified_public_updates", numerator: 999, denominator: 1, submittedBy: "Editorial operator" }
  }, res, error => { throw error; });

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.evidence.verificationStatus, "auto_pass");
  assert.equal(res.body.evidence.numerator, 4);
  assert.equal(res.body.evidence.denominator, 5);
  assert.equal(res.body.sample.numerator, 4);
  assert.equal(res.body.sample.denominator, 5);
  const insert = calls.find(call => call.sql.includes("INSERT INTO presence_kpi_evidence"));
  assert.equal(insert.params[1], 4);
  assert.equal(insert.params[2], 5);
  assert.ok(calls.some(call => call.sql === "COMMIT"));\n  assert.ok(calls.some(call => call.sql.includes("INSERT INTO presence_kpi_audit") && call.params[1] === "auto_pass"));
});

test("editorial bridge refuses an empty reporting period", async () => {
  const pool = {
    async query(sql) {
      if (sql.includes("SELECT freshness_days")) return { rowCount: 1, rows: [{ freshness_days: 30 }] };
      return { rows: [{ denominator: 0, verified_with_source: 0, attributed_and_reviewed: 0, subject_activity_verified: 0, representative_url: null, sources: [] }] };
    }
  };
  const { handler } = makeRouter(pool);
  const res = response();
  await handler()({ body: { criterionKey: "verified_public_updates" } }, res, error => { throw error; });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error, "no_recent_editorial_sample");
});
