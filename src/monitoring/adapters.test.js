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
