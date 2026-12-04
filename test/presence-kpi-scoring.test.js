const test = require("node:test");
const assert = require("node:assert/strict");
const { createPresenceRouter } = require("../src/analytics/presence-kpi");

function makeRouter(pool) {
  const handlers = {};
  const express = {
    Router: () => ({
      get: (path, handler) => { handlers[path] = handler; },
      post: () => {}
    })
  };
  createPresenceRouter({ express, pool });
  return handlers;
}
function response() {
  return {
    statusCode: 200, body: null, headers: {},
    status(code) { this.statusCode = code; return this; },
    set(name, value) { this.headers[name] = value; return this; },
    json(value) { this.body = value; return this; }
  };
}
function makePool(evidence) {
  return {
    async query(sql) {
      if (sql.includes("FROM presence_kpi_criteria")) {
        return { rows: [{
          criterionKey: "public_activity_evidence",
          componentKey: "verified_activity",
          title: "Public activity structural match",
          description: "Pattern check only",
          points: 20,
          freshnessDays: 30,
          displayOrder: 1
        }] };
      }
      if (sql.includes("FROM presence_kpi_evidence e")) {
        assert.ok(sql.includes('e.verification_status AS "verificationStatus"'));
        assert.ok(!sql.includes("WHERE e.verification_status='auto_pass'"));
        return { rows: evidence ? [evidence] : [] };
      }
      throw new Error("Unexpected query: " + sql);
    }
  };
}
async function getScore(evidence) {
  const handlers = makeRouter(makePool(evidence));
  const res = response();
  await handlers["/score"]({}, res, error => { throw error; });
  return res.body;
}

test("latest automatic FAIL overrides an older PASS and earns zero points", async () => {
  const score = await getScore({
    id: "latest-fail",
    criterionKey: "public_activity_evidence",
    numerator: 1,
    denominator: 37,
    evidenceUrl: "https://example.org/report",
    evidenceNotes: "Latest structural evaluation failed.",
    evidenceType: "system_check",
    observedAt: new Date(),
    evaluationMethod: "automatic_rule_engine",
    ruleVersion: "presence-v1",
    evaluationChecks: [{ rule: "minimum_ratio", passed: false }],
    evaluatedAt: new Date(),
    verificationStatus: "auto_fail",
    validUntil: new Date(Date.now() + 86400000),
    verifiedBy: null,
    verifiedAt: null
  });
  assert.equal(score.score, 0);
  assert.equal(score.evidenceCoverage, 0);
  assert.equal(score.components.find(item => item.key === "verified_activity").earnedPoints, 0);
});

test("latest current automatic PASS earns the criterion's full points", async () => {
  const score = await getScore({
    id: "latest-pass",
    criterionKey: "public_activity_evidence",
    numerator: 30,
    denominator: 37,
    evidenceUrl: "https://example.org/report",
    evidenceNotes: "Latest structural evaluation passed.",
    evidenceType: "system_check",
    observedAt: new Date(),
    evaluationMethod: "automatic_rule_engine",
    ruleVersion: "presence-v1",
    evaluationChecks: [{ rule: "minimum_ratio", passed: true }],
    evaluatedAt: new Date(),
    verificationStatus: "auto_pass",
    validUntil: new Date(Date.now() + 86400000),
    verifiedBy: null,
    verifiedAt: null
  });
  assert.equal(score.score, 20);
  assert.equal(score.evidenceCoverage, 100);
  assert.equal(score.components.find(item => item.key === "verified_activity").earnedPoints, 20);
});
