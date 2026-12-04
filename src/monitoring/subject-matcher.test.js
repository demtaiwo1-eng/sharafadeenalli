"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { generateSearchQueries, matchSubject, editDistance } = require("./subject-matcher");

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
