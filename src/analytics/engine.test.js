const test = require("node:test");
const assert = require("node:assert/strict");
const { classifyPost, aggregatePosts, buildReport } = require("./engine");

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


test("analytics recommends aggregate public issue responses without inferring voter preference", () => {
  const aggregate=aggregatePosts([
    {id:"road-1",platform:"facebook",published_at:"2026-12-03T10:00:00Z",text:"Ibadan road repairs are delayed and residents need a clear project timeline."},
    {id:"road-2",platform:"instagram",published_at:"2026-12-03T11:00:00Z",text:"Oyo State infrastructure update: road construction needs more transparency."},
    {id:"health-1",platform:"youtube",published_at:"2026-12-03T12:00:00Z",text:"Primary healthcare in Oyo needs better medicine availability."}
  ]);
  const report=buildReport("issue_map",aggregate,30);
  assert.equal(report.methodology.aggregateOnly,true);
  assert.match(report.methodology.recommendations,/no individual voter profiling/);
  assert.equal(report.findings.publicIssueRecommendations.length,2);
  assert.equal(report.findings.publicIssueRecommendations[0].issue,"Infrastructure, roads and transport");
  assert.match(report.findings.publicIssueRecommendations[0].recommendedPublicAction,/project status/);
  assert.match(report.findings.publicIssueRecommendations[0].interpretation,/not representative public opinion or voter preference/);
});
