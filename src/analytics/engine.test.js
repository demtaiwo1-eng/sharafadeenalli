const test = require("node:test");
const assert = require("node:assert/strict");
const { classifyPost } = require("./engine");

test("does not infer Oyo geography from the Lagos-Ibadan Expressway name alone", () => {
  const result = classifyPost({
    id: "corridor-only",
    platform: "news_rss",
    published_at: "2026-12-01T13:33:05.000Z",
    text: "LAWMA Dislodges Illegal Traders Along Lagos-Ibadan Expressway. The operation supports the Lagos clean-up initiative across the state."
  });
  assert.equal(result.geography, "oyo_unconfirmed");
  assert.deepEqual(result.geographicEvidence, []);
});

test("retains explicit Oyo and Ibadan geographic evidence", () => {
  const result = classifyPost({
    id: "ibadan-oyo",
    platform: "news_rss",
    published_at: "2026-12-01T10:00:00.000Z",
    text: "Road rehabilitation works announced in Ibadan, Oyo State."
  });
  assert.equal(result.geography, "oyo_named");
  assert.ok(result.geographicEvidence.includes("ibadan"));
  assert.ok(result.geographicEvidence.includes("oyo state"));
});
