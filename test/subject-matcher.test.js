"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { matchSubject } = require("../src/monitoring/subject-matcher");

test("matches the subject's Sharafadeen Alli spelling", () => {
  const result = matchSubject("Senator Sharafadeen Alli spoke in Ibadan");
  assert.equal(result.matched, true);
  assert.equal(result.confidence, 1);
  assert.equal(result.matchType, "full_name_or_close_spelling");
});

test("matches the Sarafadeen Ali surname variant", () => {
  const result = matchSubject("Sarafadeen Ali discussed Oyo development");
  assert.equal(result.matched, true);
  assert.equal(result.matchType, "full_name_or_close_spelling");
});

test("matches first-name spelling variants with Oyo context", () => {
  const result = matchSubject("Sharafadin attended a public event in Oyo");
  assert.equal(result.matched, true);
  assert.equal(result.matchType, "first_name_plus_context");
});

test("does not treat a generic APC mention as a subject match", () => {
  const result = matchSubject("APC held a meeting about development in Oyo");
  assert.equal(result.matched, false);
});
