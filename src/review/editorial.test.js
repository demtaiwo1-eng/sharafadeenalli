const test = require("node:test");
const assert = require("node:assert/strict");
const { evidenceReadiness, validIsoDate } = require("./editorial");

test("evidence readiness explains source, date, text, geography and subject checks", () => {
  const strong = evidenceReadiness({
    post_url: "https://example.org/story",
    published_at: "2026-12-04T09:00:00Z",
    post_text: "A detailed public update about governance in Ibadan, Oyo State, concerning Senator Sarafadeen Alli and local service delivery. This report includes supporting context and source information."
  });
  assert.equal(strong.score, 100);
  assert.equal(strong.checks.sourceTraceability.passed, true);
  assert.equal(strong.checks.geographicContext.passed, true);
  assert.equal(strong.label, "strong evidence completeness");
});

test("weak or missing source data receives a low score and no persuasion label", () => {
  const weak = evidenceReadiness({ post_url: "javascript:alert(1)", published_at: null, post_text: "hello" });
  assert.equal(weak.score, 0);
  assert.match(weak.label, /evidence/);
  assert.doesNotMatch(JSON.stringify(weak), /persuasion|support likelihood|conversion/);
  const outsideOyo = evidenceReadiness({ post_url: "https://example.org", published_at: "2026-12-04", post_text: "A long report from Epe and Iwo about an unrelated subject with no relevant subject reference and enough characters to pass the length check." });
  assert.equal(outsideOyo.checks.geographicContext.passed, false);
  assert.equal(outsideOyo.checks.subjectContext.passed, false);
});

test("14-day date inputs must be real ISO calendar dates", () => {
  assert.equal(validIsoDate("2026-12-04"), true);
  assert.equal(validIsoDate("2026-02-30"), false);
  assert.equal(validIsoDate("04-12-2026"), false);
});
