"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { generateSearchQueries, matchSubject, matchMonitoringScope, editDistance } = require("./subject-matcher");

test("generates first-name and surname combinations plus partial variants", () => {
  const queries = generateSearchQueries();
  assert.ok(queries.includes('"sarafadeen alli"'));
  assert.ok(queries.includes('"sharafadeen ali"'));
  assert.ok(queries.includes("sarafadin"));
  assert.ok(queries.includes('"senator alli"'));
});

test("matches exact and reversed full-name spelling variants", () => {
  assert.equal(matchSubject("Senator Sharafadeen Alli visits Ibadan").matchType, "full_name_or_close_spelling");
  assert.equal(matchSubject("Alli, Sarafadeen and the Oyo project").matched, true);
});

test("retains close spelling candidates and context matches", () => {
  const close = matchSubject("Sharfadeen Alli public meeting");
  assert.equal(close.matched, true);
  assert.ok(close.confidence >= 0.9);
  assert.equal(matchSubject("Sarafadeen speaks in Ibadan").matchType, "first_name_plus_context");
});

test("does not classify a bare common surname as a subject match", () => {
  assert.equal(matchSubject("Ali scored a goal").matched, false);
  assert.equal(matchSubject("Alli visited Ibadan").matched, false);
});

test("bounded edit distance handles transpositions as two edits", () => {
  assert.equal(editDistance("sarafadeen", "sarafadeem", 2), 1);
});

test("includes the Oyo and candidate hashtag combinations in discovery queries",()=>{
  const queries=generateSearchQueries();
  assert.ok(queries.includes("#sarafadeen"));
  assert.ok(queries.includes("#alli #oyo"));
  assert.ok(queries.includes("#sarafadeenalli #oyo"));
  assert.ok(queries.includes("#oyo"));
});

test("accepts explicit Oyo hashtag and local-area public discourse",()=>{
  assert.equal(matchMonitoringScope("Community update #oyo").matched,false);
  assert.equal(matchMonitoringScope("Community update #oyo #ibadan").matchType,"oyo_hashtag_with_context");
  assert.equal(matchMonitoringScope("#Alli #Oyo public meeting").matchType,"alli_oyo_hashtag_pair");
  assert.equal(matchMonitoringScope("Road repairs reported in Ibadan North").scopeType,"oyo_public_discourse");
  assert.equal(matchMonitoringScope("Senator Sarafadeen Alli visits Ogbomoso").scopeType,"candidate");
  assert.equal(matchMonitoringScope("A public update #sarafadeen").scopeType,"candidate");
  assert.equal(matchMonitoringScope("#sharafadeenalli").matchType,"candidate_hashtag");
});

test("rejects unrelated posts and weak first-name-only matches from the monitoring sample",()=>{
  assert.equal(matchMonitoringScope("Forex trading signals and market analysis").matched,false);
  assert.equal(matchMonitoringScope("Sarafadeen speaks").matched,false);
  assert.equal(matchMonitoringScope("Sharfadeen speaks in Lagos").matched,false);
  assert.equal(matchMonitoringScope("A footballer named Ali scores in Lagos").matched,false);
  assert.equal(matchMonitoringScope("Ogun State policy announcement").matched,false);
  assert.equal(matchMonitoringScope("#Alli roadworks on Lagos-Ibadan Expressway").matched,false);
});
