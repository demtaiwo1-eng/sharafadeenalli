const test = require("node:test");
const assert = require("node:assert/strict");
const { buildMediaMeasurements, hhi, normalizedEntropy } = require("./media-measurement");

test("computes concentration and diversity transparently", () => {
  assert.equal(hhi([50, 50]), 0.5);
  assert.equal(hhi([100]), 1);
  assert.equal(normalizedEntropy([50, 50]), 1);
  assert.equal(normalizedEntropy([100]), 0);
});

test("reports source, platform, date and geography coverage without a political score", () => {
  const now = new Date("2026-12-04T12:00:00Z");
  const report = buildMediaMeasurements([
    { platform:"facebook", source:"one.example", text:"Ibadan road project update", url:"https://one.example/a", publishedAt:"2026-12-03T10:00:00Z", geography:"oyo_named", geographicEvidence:["ibadan"], issues:[{label:"Infrastructure"}] },
    { platform:"youtube", source:"two.example", text:"Oyo education programme update", url:"https://two.example/b", publishedAt:"2026-11-20T10:00:00Z", geography:"oyo_named", geographicEvidence:["oyo"], issues:[{label:"Education"}] },
    { platform:"facebook", source:"one.example", text:"Oyo governance public report", publishedAt:null, geography:"oyo_unconfirmed", issues:[{label:"Governance"}] }
  ], { now });

  assert.equal(report.sample.records, 3);
  assert.equal(report.sample.distinctSources, 2);
  assert.equal(report.indicators.dateCompletenessPct, 66.7);
  assert.equal(report.indicators.sourceLinkCompletenessPct, 66.7);
  assert.equal(report.indicators.explicitOyoGeographicEvidencePct, 66.7);
  assert.equal(report.indicators.last7DaysSharePct, 33.3);
  assert.ok(report.interpretation.some(text => text.includes("not a probability sample")));
  assert.ok(!("politicalScore" in report));
  assert.ok(!("electability" in report));
});
