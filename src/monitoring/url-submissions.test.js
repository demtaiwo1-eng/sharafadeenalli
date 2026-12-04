"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { canonicalizePublicUrl, identifyPlatform, extractYouTubeId } = require("./url-submissions");

test("accepts only HTTPS URLs on explicitly supported platform hosts", () => {
  assert.equal(identifyPlatform(canonicalizePublicUrl("https://www.youtube.com/watch?v=abcdefghijk").host), "youtube");
  assert.equal(canonicalizePublicUrl("http://www.youtube.com/watch?v=abcdefghijk"), null);
  assert.equal(canonicalizePublicUrl("https://example.com/post"), null);
  assert.equal(canonicalizePublicUrl("https://user:pass@reddit.com/comments/abc/post"), null);
  assert.equal(canonicalizePublicUrl("https://reddit.com:8443/comments/abc/post"), null);
});

test("removes tracking parameters while preserving provider identifiers", () => {
  const result = canonicalizePublicUrl("https://www.youtube.com/watch?v=abcdefghijk&utm_source=share&fbclid=tracking");
  assert.equal(result.canonicalUrl, "https://www.youtube.com/watch?v=abcdefghijk");
});

test("identifies common YouTube URL forms", () => {
  assert.equal(extractYouTubeId(new URL("https://youtu.be/abcdefghijk")), "abcdefghijk");
  assert.equal(extractYouTubeId(new URL("https://www.youtube.com/watch?v=abcdefghijk")), "abcdefghijk");
  assert.equal(extractYouTubeId(new URL("https://youtube.com/shorts/abcdefghijk")), "abcdefghijk");
  assert.equal(extractYouTubeId(new URL("https://youtube.com/watch?v=bad")), "bad");
});

test("does not treat unrelated hosts as supported sources", () => {
  assert.equal(identifyPlatform("not-facebook.com"), "unsupported");
});
