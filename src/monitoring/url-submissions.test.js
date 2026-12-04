"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { canonicalizePublicUrl, identifyPlatform, extractYouTubeId, resolveSubmittedPost } = require("./url-submissions");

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


test("YouTube URL resolver retrieves source metadata through the Data API", async (t) => {
  const originalFetch = global.fetch;
  const originalKey = process.env.YOUTUBE_API_KEY;
  t.after(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = originalKey;
  });
  process.env.YOUTUBE_API_KEY = "test-api-key";
  global.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "www.googleapis.com");
    assert.equal(url.searchParams.get("id"), "abcdefghijk");
    return new Response(JSON.stringify({ items: [{
      id: "abcdefghijk",
      snippet: { title: "Senator Sarafadeen Alli public update", description: "Public information", channelTitle: "Oyo Channel", channelId: "channel-1", publishedAt: "2026-12-04T10:00:00Z" }
    }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const result = await resolveSubmittedPost({
    platform: "youtube",
    url: new URL("https://www.youtube.com/watch?v=abcdefghijk"),
    getOAuthAccessToken: async () => null
  });
  assert.equal(result.externalId, "abcdefghijk");
  assert.equal(result.authorId, "channel-1");
  assert.match(result.text, /Sarafadeen Alli/);
});

test("Bluesky URL resolver resolves the handle and retrieves the public post", async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("com.atproto.identity.resolveHandle")) {
      return new Response(JSON.stringify({ did: "did:plc:camptechtest" }), { status: 200 });
    }
    if (url.pathname.endsWith("app.bsky.feed.getPostThread")) {
      return new Response(JSON.stringify({ thread: { post: {
        uri: "at://did:plc:camptechtest/app.bsky.feed.post/rkey1",
        indexedAt: "2026-12-04T10:00:00Z",
        record: { text: "Sarafadeen Alli public service update", createdAt: "2026-12-04T09:00:00Z" },
        author: { did: "did:plc:camptechtest", handle: "public.example" }
      } } }), { status: 200 });
    }
    throw new Error("unexpected_bluesky_endpoint");
  };
  const result = await resolveSubmittedPost({
    platform: "bluesky",
    url: new URL("https://bsky.app/profile/public.example/post/rkey1"),
    getOAuthAccessToken: async () => null
  });
  assert.equal(result.externalId, "at://did:plc:camptechtest/app.bsky.feed.post/rkey1");
  assert.equal(result.authorId, "did:plc:camptechtest");
  assert.match(result.text, /Sarafadeen Alli/);
});

test("YouTube resolver reports missing API access rather than claiming collection", async () => {
  const originalKey = process.env.YOUTUBE_API_KEY;
  delete process.env.YOUTUBE_API_KEY;
  try {
    const result = await resolveSubmittedPost({
      platform: "youtube",
      url: new URL("https://youtu.be/abcdefghijk"),
      getOAuthAccessToken: async () => null
    });
    assert.equal(result.status, "permission_denied");
    assert.equal(result.errorCode, "youtube_api_key_missing");
  } finally {
    if (originalKey === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = originalKey;
  }
});
