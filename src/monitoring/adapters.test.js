const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { runAdapter } = require("./adapters");

describe("monitoring adapter tests (shared fetch mock)", { concurrency: false }, () => {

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

  const requestedFeeds = [];
  global.fetch = async (input) => {
    const url = String(input);
    requestedFeeds.push(url);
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
  assert.equal(result.posts.length, 2, JSON.stringify({ result, requestedFeeds, configuredFeeds: process.env.NEWS_RSS_FEEDS }));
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
  assert.equal(facebook.diagnostics.apiPostsReturned, 2);
  assert.equal(facebook.diagnostics.postsCollected, 1);
  assert.equal(facebook.diagnostics.postsMatchingOyo, 1);
  assert.equal(facebook.diagnostics.postsOutsideOyoContext, 0);
  
  assert.equal(facebook.diagnostics.identityValidated, true);
  assert.equal(facebook.diagnostics.pagesFound, 1);
  assert.equal(facebook.diagnostics.apiPostsReturned, 2);
  assert.deepEqual(facebook.diagnostics.missingPermissions, []);
  assert.equal(instagram.posts.length, 1);
  
  assert.equal(instagram.diagnostics.mediaCollected, 2);
  assert.equal(instagram.diagnostics.mediaOutsideOyoContext, 1);
  assert.equal(instagram.diagnostics.linkedInstagramAccounts, 1);
  assert.equal(instagram.diagnostics.mediaReturned, 2);
  assert.deepEqual(instagram.diagnostics.missingPermissions, []);
});


test("Meta relevance accepts Oyo hashtags and local context without generic Alli false positives", async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/me")) return new Response(JSON.stringify({ id:"u1" }), { status:200 });
    if (url.pathname.endsWith("/me/permissions")) return new Response(JSON.stringify({ data:[
      { permission:"pages_show_list", status:"granted" },
      { permission:"pages_read_engagement", status:"granted" },
      { permission:"instagram_basic", status:"granted" }
    ]}), { status:200 });
    if (url.pathname.endsWith("/me/accounts")) return new Response(JSON.stringify({ data:[{
      id:"page-1", name:"Public Oyo Page", access_token:"page-token", instagram_business_account:{ id:"ig-1" }
    }]}), { status:200 });
    if (url.pathname.endsWith("/page-1/posts")) return new Response(JSON.stringify({ data:[
      { id:"fb-oyo", message:"#Oyo community infrastructure update", permalink_url:"https://www.facebook.com/page/posts/oyo", created_time:"2026-12-02T10:00:00+0000" },
      { id:"fb-alli", message:"#Alli public meeting in Ibadan", permalink_url:"https://www.facebook.com/page/posts/alli", created_time:"2026-12-02T10:01:00+0000" },
      { id:"fb-noise", message:"#Alli fashion trend discussion", permalink_url:"https://www.facebook.com/page/posts/noise", created_time:"2026-12-02T10:02:00+0000" },
      { id:"fb-name", message:"Senator Sharafadeen Alli statement", permalink_url:"https://www.facebook.com/page/posts/name", created_time:"2026-12-02T10:03:00+0000" },
      { id:"fb-road", message:"#Alli roadworks on Lagos-Ibadan Expressway", permalink_url:"https://www.facebook.com/page/posts/road", created_time:"2026-12-02T10:04:00+0000" }
    ]}), { status:200 });
    if (url.pathname.endsWith("/ig-1/media")) return new Response(JSON.stringify({ data:[
      { id:"ig-oyo", caption:"#Oyo #Ibadan public service update", permalink:"https://www.instagram.com/p/oyo/", timestamp:"2026-12-02T10:00:00+0000", username:"public_oyo" },
      { id:"ig-noise", caption:"#Alli fashion and lifestyle", permalink:"https://www.instagram.com/p/noise/", timestamp:"2026-12-02T10:01:00+0000", username:"public_oyo" }
    ]}), { status:200 });
    throw new Error("unexpected_graph_api_path");
  };
  const fb = await runAdapter("facebook", { accessToken:"user-token" });
  const ig = await runAdapter("instagram", { accessToken:"user-token" });
  assert.deepEqual(fb.posts.map(post=>post.id), ["fb-oyo","fb-alli","fb-name"]);
  assert.deepEqual(ig.posts.map(post=>post.id), ["ig-oyo"]);
  assert.equal(fb.diagnostics.postsMatchingOyo, 2);
  assert.equal(fb.diagnostics.postsOutsideOyoContext, 1);
  assert.equal(ig.diagnostics.mediaMatchingOyo, 1);
  assert.equal(ig.diagnostics.mediaOutsideOyoContext, 1);
});


test("YouTube comment diagnostics preserve the provider's safe 403 reason", async (t) => {
  const originalFetch = global.fetch;
  const originalKey = process.env.YOUTUBE_API_KEY;
  t.after(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = originalKey;
  });
  process.env.YOUTUBE_API_KEY = "test-key";
  global.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("key"), "test-key");
    assert.equal(options.headers?.Authorization, undefined);
    if (url.pathname.endsWith("/youtube/v3/search")) {
      return new Response(JSON.stringify({ items: [{
        id: { videoId: "video-1" },
        snippet: {
          title: "Sarafadeen Alli public update",
          description: "Public information",
          channelTitle: "Test channel",
          publishedAt: "2026-12-02T10:00:00Z"
        }
      }]}), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.pathname.endsWith("/youtube/v3/commentThreads")) {
      return new Response(JSON.stringify({ error: {
        code: 403,
        message: "The video has disabled comments.",
        errors: [{
          message: "The video has disabled comments.",
          domain: "youtube.commentThread",
          reason: "commentsDisabled"
        }]
      }}), { status: 403, headers: { "content-type": "application/json" } });
    }
    throw new Error("unexpected_youtube_api_path");
  };

  const result = await runAdapter("youtube", { accessToken: "existing-readonly-oauth-token" });
  assert.equal(result.posts.length, 1);
  assert.equal(result.diagnostics.commentFetchErrors, 1);
  assert.equal(result.diagnostics.youtubeAuthMode, "api_key");
  assert.equal(result.diagnostics.lastCommentError.httpStatus, 403);
  assert.equal(result.diagnostics.lastCommentError.providerReason, "commentsDisabled");
  assert.equal(result.diagnostics.lastCommentError.providerDomain, "youtube.commentThread");
  assert.match(result.diagnostics.lastCommentError.providerMessage, /disabled comments/i);
});


test("YouTube skip ledger forwards attempted IDs and retains posts without refetching comments", async (t) => {
  const originalFetch = global.fetch;
  const originalKey = process.env.YOUTUBE_API_KEY;
  t.after(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = originalKey;
  });
  process.env.YOUTUBE_API_KEY = "test-key";
  global.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/youtube/v3/search")) {
      return new Response(JSON.stringify({ items: [{
        id: { videoId: "video-1" },
        snippet: {
          title: "Sarafadeen Alli public update",
          description: "Public information",
          channelTitle: "Test channel",
          publishedAt: "2026-12-02T10:00:00Z"
        }
      }]}), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.pathname.endsWith("/youtube/v3/commentThreads")) {
      throw new Error("comment_fetch_should_have_been_skipped");
    }
    throw new Error("unexpected_youtube_api_path");
  };

  const result = await runAdapter("youtube", {
    accessToken: "existing-readonly-oauth-token",
    skipVideoIds: ["video-1"]
  });
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].id, "video-1");
  assert.deepEqual(result.posts[0].replies, []);
  assert.equal(result.diagnostics.commentVideosChecked, 0);
  assert.equal(result.diagnostics.commentVideoIdsSkipped, 1);
  assert.deepEqual(result.diagnostics.commentVideoIdsAttempted, []);
});


test("YouTube permission failures are not added to the 24-hour skip ledger", async (t) => {
  const originalFetch = global.fetch;
  const originalKey = process.env.YOUTUBE_API_KEY;
  t.after(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = originalKey;
  });
  process.env.YOUTUBE_API_KEY = "test-key";
  global.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/youtube/v3/search")) {
      return new Response(JSON.stringify({ items: [{
        id: { videoId: "permission-video" },
        snippet: {
          title: "Sarafadeen Alli public update",
          description: "Public information",
          channelTitle: "Test channel",
          publishedAt: "2026-12-02T10:00:00Z"
        }
      }]}), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.pathname.endsWith("/youtube/v3/commentThreads")) {
      return new Response(JSON.stringify({
        error: { code: 403, message: "Insufficient Permission", errors: [{ reason: "insufficientPermissions", domain: "youtube.commentThread" }] }
      }), { status: 403, headers: { "content-type": "application/json" } });
    }
    throw new Error("unexpected_youtube_api_path");
  };

  const result = await runAdapter("youtube", { accessToken: "oauth-token" });
  assert.equal(result.diagnostics.commentFetchErrors, 1);
  assert.equal(result.diagnostics.lastCommentError.providerReason, "insufficientPermissions");
  assert.deepEqual(result.diagnostics.commentVideoIdsAttempted, []);
});


test("Meta adapters use a connected public page identity as subject context", async (t) => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/me")) return new Response(JSON.stringify({ id:"u1" }), { status:200 });
    if (url.pathname.endsWith("/me/permissions")) return new Response(JSON.stringify({ data:[
      { permission:"pages_show_list", status:"granted" },
      { permission:"pages_read_engagement", status:"granted" },
      { permission:"instagram_basic", status:"granted" }
    ]}), { status:200 });
    if (url.pathname.endsWith("/me/accounts")) return new Response(JSON.stringify({ data:[{
      id:"page-identity", name:"Senator Sarafadeen Alli", access_token:"page-token",
      instagram_business_account:{ id:"ig-identity" }
    }]}), { status:200 });
    if (url.pathname.endsWith("/page-identity/posts")) return new Response(JSON.stringify({ data:[
      { id:"fb-page-identity", message:"Community programme update", permalink_url:"https://facebook.com/page/posts/identity", created_time:"2026-12-03T08:00:00+0000" }
    ]}), { status:200 });
    if (url.pathname.endsWith("/ig-identity/media")) return new Response(JSON.stringify({ data:[
      { id:"ig-account-identity", caption:"Community programme update", permalink:"https://instagram.com/p/identity/", timestamp:"2026-12-03T08:00:00+0000", username:"public_account" }
    ]}), { status:200 });
    throw new Error("unexpected_graph_api_path");
  };
  const fb=await runAdapter("facebook",{accessToken:"user-token"});
  const ig=await runAdapter("instagram",{accessToken:"user-token"});
  assert.deepEqual(fb.posts.map(post=>post.id),["fb-page-identity"]);
  assert.equal(fb.diagnostics.postsMatchedByPageIdentity,1);
  assert.deepEqual(ig.posts.map(post=>post.id),["ig-account-identity"]);
  assert.equal(ig.diagnostics.mediaMatchedByAccountIdentity,1);
});


test("Meta adapters read authorized comments, indexable text, and rotate completed post IDs", async (t) => {
  const originalFetch=global.fetch;
  const originalPostLimit=process.env.META_COMMENT_POSTS_PER_RUN;
  const originalCommentLimit=process.env.META_COMMENTS_PER_POST;
  delete process.env.META_COMMENT_POSTS_PER_RUN;
  delete process.env.META_COMMENTS_PER_POST;
  t.after(()=>{
    global.fetch=originalFetch;
    if(originalPostLimit===undefined) delete process.env.META_COMMENT_POSTS_PER_RUN;
    else process.env.META_COMMENT_POSTS_PER_RUN=originalPostLimit;
    if(originalCommentLimit===undefined) delete process.env.META_COMMENTS_PER_POST;
    else process.env.META_COMMENTS_PER_POST=originalCommentLimit;
  });
  const calls=[];
  global.fetch=async(input)=>{
    const url=new URL(String(input));
    calls.push(url);
    const json=(body)=>new Response(JSON.stringify(body),{status:200,headers:{"content-type":"application/json"}});
    if(url.pathname.endsWith("/me")) return json({id:"user-1"});
    if(url.pathname.endsWith("/me/permissions")) return json({data:[
      {permission:"pages_show_list",status:"granted"},
      {permission:"pages_read_engagement",status:"granted"},
      {permission:"pages_read_user_content",status:"granted"},
      {permission:"instagram_basic",status:"granted"},
      {permission:"instagram_manage_comments",status:"granted"}
    ]});
    if(url.pathname.endsWith("/me/accounts")) return json({data:[{
      id:"page-1",name:"Senator Sarafadeen Alli",access_token:"page-token",
      instagram_business_account:{id:"ig-1"}
    }]});
    if(url.pathname.endsWith("/page-1/posts")) {
      assert.equal(url.searchParams.get("limit"),"100");
      return json({data:[
        {id:"fb-post-1",message:"Public meeting in Oyo State",permalink_url:"https://facebook.com/p/1",created_time:"2026-12-03T10:00:00+0000"},
        {id:"fb-post-2",message:"Community health programme in Ibadan",permalink_url:"https://facebook.com/p/2",created_time:"2026-12-03T10:01:00+0000"}
      ]});
    }
    if(url.pathname.endsWith("/fb-post-1/comments")) {
      assert.equal(url.searchParams.get("limit"),"100");
      return json({data:[
        {id:"fb-comment-1",message:"Please improve primary healthcare in Oyo",created_time:"2026-12-03T10:05:00+0000"},
        {id:"fb-comment-2",message:"We need safer roads in Ibadan",created_time:"2026-12-03T10:06:00+0000"}
      ]});
    }
    if(url.pathname.endsWith("/fb-post-2/comments")) return json({data:[
      {id:"fb-comment-3",message:"More health centres are needed",created_time:"2026-12-03T10:07:00+0000"}
    ]});
    if(url.pathname.endsWith("/ig-1/media")) return json({data:[
      {id:"ig-post-1",caption:"Sarafadeen Alli community update in Oyo",permalink:"https://instagram.com/p/ig1",timestamp:"2026-12-03T11:00:00+0000",username:"public_account"}
    ]});
    if(url.pathname.endsWith("/ig-post-1/comments")) {
      assert.equal(url.searchParams.get("limit"),"100");
      return json({data:[
        {id:"ig-comment-1",text:"We need better schools in Ibadan",timestamp:"2026-12-03T11:05:00+0000"}
      ]});
    }
    throw new Error("unexpected_graph_api_path: "+url.pathname);
  };
  const facebook=await runAdapter("facebook",{accessToken:"user-token"});
  const instagram=await runAdapter("instagram",{accessToken:"user-token"});
  assert.equal(facebook.diagnostics.commentPermissionReady,true);
  assert.equal(facebook.diagnostics.commentPostsChecked,2);
  assert.equal(facebook.diagnostics.commentsReturned,3);
  assert.deepEqual(facebook.diagnostics.commentPostIdsAttempted,["fb-post-1","fb-post-2"]);
  assert.deepEqual(facebook.posts.flatMap(post=>post.replies).map(comment=>comment.id),["fb-comment-1","fb-comment-2","fb-comment-3"]);
  assert.equal(instagram.diagnostics.commentPermissionReady,true);
  assert.equal(instagram.diagnostics.commentPostsChecked,1);
  assert.equal(instagram.diagnostics.commentsReturned,1);
  assert.deepEqual(instagram.diagnostics.commentPostIdsAttempted,["ig-post-1"]);
  assert.equal(instagram.posts[0].replies[0].text,"We need better schools in Ibadan");
  assert.ok(calls.some(url=>url.pathname.endsWith("/fb-post-1/comments")));
  assert.ok(calls.some(url=>url.pathname.endsWith("/ig-post-1/comments")));
});

test("Bluesky authenticated search returns subject-matched posts with canonical links", async (t) => {
  const originalFetch = global.fetch;
  const originalHandle = process.env.BLUESKY_HANDLE;
  const originalPassword = process.env.BLUESKY_APP_PASSWORD;
  t.after(() => {
    global.fetch = originalFetch;
    if (originalHandle === undefined) delete process.env.BLUESKY_HANDLE;
    else process.env.BLUESKY_HANDLE = originalHandle;
    if (originalPassword === undefined) delete process.env.BLUESKY_APP_PASSWORD;
    else process.env.BLUESKY_APP_PASSWORD = originalPassword;
  });
  process.env.BLUESKY_HANDLE = "camptech.test";
  process.env.BLUESKY_APP_PASSWORD = "dedicated-app-password";
  global.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/com.atproto.server.createSession")) {
      const body = JSON.parse(options.body);
      assert.equal(body.identifier, "camptech.test");
      assert.equal(body.password, "dedicated-app-password");
      return new Response(JSON.stringify({
        accessJwt: "test-access-jwt",
        refreshJwt: "test-refresh-jwt",
        didDoc: { service: [{ type: "AtprotoPersonalDataServer", serviceEndpoint: "https://bsky.social" }] }
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    assert.equal(url.hostname, "bsky.social");
    assert.equal(url.pathname, "/xrpc/app.bsky.feed.searchPosts");
    assert.equal(url.searchParams.get("sort"), "latest");
    assert.equal(url.searchParams.get("limit"), "100");
    assert.equal(options.headers.Authorization, "Bearer test-access-jwt");
    assert.equal(options.headers["atproto-proxy"], "did:web:api.bsky.app#bsky_appview");
    return new Response(JSON.stringify({ posts: [
      {
        uri: "at://did:plc:example/app.bsky.feed.post/abc123",
        indexedAt: "2026-12-04T09:00:00.000Z",
        author: { handle: "oyo-watcher.bsky.social", displayName: "Oyo Watcher" },
        record: { text: "Senator Sharafadeen Alli spoke about public infrastructure in Oyo", createdAt: "2026-12-04T08:59:00.000Z" }
      },
      {
        uri: "at://did:plc:example/app.bsky.feed.post/xyz789",
        indexedAt: "2026-12-04T09:01:00.000Z",
        author: { handle: "other.bsky.social" },
        record: { text: "A fashion post unrelated to the monitored subject", createdAt: "2026-12-04T09:00:00.000Z" }
      }
    ]}), { status: 200, headers: { "content-type": "application/json" } });
  };
  const result = await runAdapter("bluesky");
  assert.equal(result.configured, true);
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].id, "at://did:plc:example/app.bsky.feed.post/abc123");
  assert.equal(result.posts[0].url, "https://bsky.app/profile/oyo-watcher.bsky.social/post/abc123");
  assert.match(result.posts[0].text, /Sharafadeen Alli/);
});

});

test("Mastodon scans Oyo and candidate hashtags and excludes unrelated Alli posts",async(t)=>{
  const originalFetch=global.fetch;
  const originalInstance=process.env.MASTODON_INSTANCE_URL;
  t.after(()=>{
    global.fetch=originalFetch;
    if(originalInstance===undefined)delete process.env.MASTODON_INSTANCE_URL;
    else process.env.MASTODON_INSTANCE_URL=originalInstance;
  });
  process.env.MASTODON_INSTANCE_URL="https://mastodon.example";
  const status=(id,content)=>({id,content:"<p>"+content+"</p>",url:"https://mastodon.example/@public/"+id,account:{acct:"public"},created_at:"2026-12-02T10:00:00.000Z"});
  global.fetch=async input=>{
    const url=new URL(String(input));
    const tag=url.pathname.split("/").pop();
    const data=tag==="oyo"?[status("m-oyo","#Oyo #Ibadan community service update")]
      :tag==="sarafadeen"?[status("m-candidate","#Sarafadeen public statement")]
      :tag==="alli"?[status("m-noise","#Alli fashion trends"),status("m-alli-oyo","#Alli #Oyo public discussion")]
      :[];
    return new Response(JSON.stringify(data),{status:200,headers:{"content-type":"application/json"}});
  };
  const result=await runAdapter("mastodon");
  assert.deepEqual(result.posts.map(post=>post.id).sort(),["m-alli-oyo","m-candidate","m-oyo"]);
});


test("GDELT accepts JSON payloads even when the provider labels them text/plain",async(t)=>{
  const originalFetch=global.fetch;
  t.after(()=>{global.fetch=originalFetch;});
  global.fetch=async input=>{
    const url=new URL(String(input));
    assert.equal(url.hostname,"api.gdeltproject.org");
    assert.equal(url.searchParams.get("maxrecords"),"75");
    assert.equal(url.searchParams.get("timespan"),"7d");
    return new Response(JSON.stringify({articles:[{
      url:"https://news.example/oyo-update",
      title:"Oyo State public health update",
      seendate:"20261207T010000Z",
      domain:"news.example"
    }]}),{status:200,headers:{"content-type":"text/plain"}});
  };
  const result=await runAdapter("gdelt");
  assert.equal(result.configured,true);
  assert.equal(result.posts.length,1);
  assert.equal(result.posts[0].url,"https://news.example/oyo-update");
});

test("Bluesky uses unauthenticated public AppView search for Oyo and candidate hashtags",async(t)=>{
  const originalFetch=global.fetch;
  t.after(()=>{global.fetch=originalFetch;});
  let requestedUrl="";
  let requestedHeaders={};
  global.fetch=async(input,options={})=>{
    requestedUrl=String(input);
    requestedHeaders=options.headers||{};
    return new Response(JSON.stringify({posts:[
      {uri:"at://did:plc:abc/app.bsky.feed.post/oyo1",indexedAt:"2026-12-07T01:00:00Z",author:{did:"did:plc:abc",handle:"oyo.example"},record:{text:"Community update #oyo #ibadan",createdAt:"2026-12-07T01:00:00Z"}},
      {uri:"at://did:plc:abc/app.bsky.feed.post/noise1",indexedAt:"2026-12-07T01:00:00Z",author:{did:"did:plc:abc",handle:"noise.example"},record:{text:"#alli fashion trend",createdAt:"2026-12-07T01:00:00Z"}},
      {uri:"at://did:plc:def/app.bsky.feed.post/candidate1",indexedAt:"2026-12-07T01:00:00Z",author:{did:"did:plc:def",handle:"candidate.example"},record:{text:"Public update #sarafadeen",createdAt:"2026-12-07T01:00:00Z"}}
    ]}),{status:200,headers:{"content-type":"application/json"}});
  };
  const result=await runAdapter("bluesky");
  assert.match(requestedUrl,/public\.api\.bsky\.app/);
  assert.equal(requestedHeaders.Authorization,undefined);
  assert.deepEqual(result.posts.map(post=>post.id).sort(),[
    "at://did:plc:abc/app.bsky.feed.post/oyo1",
    "at://did:plc:def/app.bsky.feed.post/candidate1"
  ]);
});

test("Mastodon defaults to public mastodon.social hashtag timelines",async(t)=>{
  const originalFetch=global.fetch;
  const originalInstance=process.env.MASTODON_INSTANCE_URL;
  t.after(()=>{
    global.fetch=originalFetch;
    if(originalInstance===undefined)delete process.env.MASTODON_INSTANCE_URL;
    else process.env.MASTODON_INSTANCE_URL=originalInstance;
  });
  delete process.env.MASTODON_INSTANCE_URL;
  let requestedHost="";
  global.fetch=async input=>{
    requestedHost=new URL(String(input)).hostname;
    return new Response(JSON.stringify([]),{status:200,headers:{"content-type":"application/json"}});
  };
  const result=await runAdapter("mastodon");
  assert.equal(requestedHost,"mastodon.social");
  assert.equal(result.configured,true);
  assert.match(result.note,/mastodon\.social by default/);
});
