const test = require("node:test");
const assert = require("node:assert/strict");
const { runAdapter } = require("./adapters");

test("RSS collector keeps official Oyo updates and Oyo-relevant newsroom items only", async (t) => {
  const originalFetch = global.fetch;
  const originalFeeds = process.env.NEWS_RSS_FEEDS;
  t.after(() => {
    global.fetch = originalFetch;
    if (originalFeeds === undefined) delete process.env.NEWS_RSS_FEEDS;
    else process.env.NEWS_RSS_FEEDS = originalFeeds;
  });

  process.env.NEWS_RSS_FEEDS = [
    "https://oyostate.gov.ng/feed/",
    "https://www.channelstv.com/feed/",
    "https://www.premiumtimesng.com/feed"
  ].join(",");

  const feed = (items) => new Response(
    `<?xml version="1.0"?><rss><channel>${items}</channel></rss>`,
    { status: 200, headers: { "content-type": "application/rss+xml" } }
  );
  const item = (title, link, date, description = "") =>
    `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate><description>${description}</description></item>`;

  global.fetch = async (input) => {
    const url = String(input);
    if (url.includes("oyostate.gov.ng")) {
      return feed(item("Oyo Govt commissions solar project at Iseyin", "https://oyostate.gov.ng/solar-project", "Mon, 30 Nov 2026 12:52:20 +0000"));
    }
    if (url.includes("channelstv.com")) {
      return feed(
        item("Ibadan residents discuss road repairs", "https://www.channelstv.com/ibadan-roads", "Tue, 01 Dec 2026 10:00:00 +0000") +
        item("National business report", "https://www.channelstv.com/business", "Tue, 01 Dec 2026 10:05:00 +0000") +
        item("LAWMA Dislodges Traders Along Lagos-Ibadan Expressway", "https://www.channelstv.com/lagos-ibadan", "Tue, 01 Dec 2026 10:10:00 +0000")
      );
    }
    throw new Error("feed_unavailable");
  };

  const result = await runAdapter("news_rss");
  assert.equal(result.configured, true);
  assert.equal(result.posts.length, 2);
  assert.ok(result.posts.some(post => post.url === "https://oyostate.gov.ng/solar-project"));
  assert.ok(result.posts.some(post => post.url === "https://www.channelstv.com/ibadan-roads"));
  assert.ok(result.posts.every(post => post.queryMatched === true));
  assert.ok(!result.posts.some(post => post.url.endsWith("/business")));
});

test("Meta adapters collect Oyo-relevant Facebook Page posts and linked Instagram media", async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });

  global.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/me")) {
      return new Response(JSON.stringify({ id:"user-1", name:"Test Meta User" }), { status:200, headers:{ "content-type":"application/json" } });
    }
    if (url.pathname.endsWith("/me/permissions")) {
      return new Response(JSON.stringify({ data:[
        { permission:"pages_show_list", status:"granted" },
        { permission:"pages_read_engagement", status:"granted" },
        { permission:"instagram_basic", status:"granted" }
      ]}), { status:200, headers:{ "content-type":"application/json" } });
    }
    if (url.pathname.endsWith("/me/accounts")) {
      return new Response(JSON.stringify({ data: [{
        id: "page-1",
        name: "Oyo Public Page",
        access_token: "page-token",
        instagram_business_account: { id: "ig-1" }
      }]}), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.pathname.endsWith("/page-1/posts")) {
      assert.equal(url.searchParams.get("access_token"), "page-token");
      return new Response(JSON.stringify({ data: [
        { id: "fb-1", message: "Oyo State community road project update", permalink_url: "https://www.facebook.com/oyopage/posts/1", created_time: "2026-12-01T10:00:00+0000" },
        { id: "fb-2", message: "National entertainment update", permalink_url: "https://www.facebook.com/oyopage/posts/2", created_time: "2026-12-01T10:05:00+0000" }
      ]}), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.pathname.endsWith("/ig-1/media")) {
      assert.equal(url.searchParams.get("access_token"), "page-token");
      return new Response(JSON.stringify({ data: [
        { id: "ig-1-post", caption: "Community water project in Iseyin", permalink: "https://www.instagram.com/p/oyo1/", timestamp: "2026-12-01T11:00:00+0000", username: "oyo_public" },
        { id: "ig-2-post", caption: "Weekend fashion photo", permalink: "https://www.instagram.com/p/other/", timestamp: "2026-12-01T11:05:00+0000", username: "oyo_public" }
      ]}), { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new Error("unexpected_graph_api_path");
  };

  const facebook = await runAdapter("facebook", { accessToken: "user-token" });
  const instagram = await runAdapter("instagram", { accessToken: "user-token" });
  assert.equal(facebook.posts.length, 1);
  assert.equal(facebook.posts[0].id, "fb-1");
  assert.equal(facebook.posts[0].author, "Oyo Public Page");
  assert.equal(facebook.diagnostics.identityValidated, true);
  assert.equal(facebook.diagnostics.pagesFound, 1);
  assert.equal(facebook.diagnostics.apiPostsReturned, 2);
  assert.deepEqual(facebook.diagnostics.missingPermissions, []);
  assert.equal(instagram.posts.length, 1);
  assert.equal(instagram.posts[0].id, "ig-1-post");
  assert.equal(instagram.posts[0].author, "oyo_public");
  assert.equal(instagram.diagnostics.linkedInstagramAccounts, 1);
  assert.equal(instagram.diagnostics.mediaReturned, 2);
  assert.deepEqual(instagram.diagnostics.missingPermissions, []);
});
