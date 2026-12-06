const test = require("node:test");
const assert = require("node:assert/strict");
const { getIntegrationCatalog } = require("../src/integrations/catalog");

test("configured credentials are never presented as a validated connection", () => {
  const rows = getIntegrationCatalog({
    META_APP_ID: "test-app-id",
    META_APP_SECRET: "test-app-secret",
    FACEBOOK_ACCESS_TOKEN: "test-token"
  });
  const facebook = rows.find(item => item.id === "facebook");
  assert.equal(facebook.configured, true);
  assert.equal(facebook.configurationStatus, "credentials_present");
  assert.equal(facebook.connectionStatus, "credentials_present_not_validated");
  assert.equal(facebook.connected, false);
  assert.equal(facebook.collectorStatus, "implemented");
});

test("missing provider credentials remain distinct from an unimplemented collector", () => {
  const rows = getIntegrationCatalog({});
  const reddit = rows.find(item => item.id === "reddit");
  const threads = rows.find(item => item.id === "threads");
  assert.equal(reddit.configurationStatus, "missing_credentials");
  assert.equal(reddit.connectionStatus, "not_configured");
  assert.equal(reddit.collectorStatus, "implemented");
  assert.equal(threads.configurationStatus, "missing_credentials");
  assert.equal(threads.collectorStatus, "not_implemented");
});

test("public APIs are described as untested public access, not connected accounts", () => {
  const rows = getIntegrationCatalog({});
  const gdelt = rows.find(item => item.id === "gdelt");
  const hackerNews = rows.find(item => item.id === "hacker_news");
  assert.ok(gdelt);
  assert.equal(gdelt.configurationStatus, "no_credentials_required");
  assert.equal(gdelt.connectionStatus, "public_access_not_tested");
  assert.equal(gdelt.collectorStatus, "implemented");
  assert.equal(hackerNews.configurationStatus, "no_credentials_required");
  assert.equal(hackerNews.connectionStatus, "public_access_not_tested");
  assert.equal(hackerNews.collectorStatus, "not_implemented");
});

test("WhatsApp is identified as a separate webhook integration", () => {
  const rows = getIntegrationCatalog({});
  const whatsapp = rows.find(item => item.id === "whatsapp");
  assert.equal(whatsapp.collectorStatus, "separate_webhook_integration");
});


test("Bluesky and Mastodon public collectors do not require account credentials",()=>{
  const rows=getIntegrationCatalog({});
  for(const id of ["bluesky","mastodon"]){
    const provider=rows.find(item=>item.id===id);
    assert.equal(provider.configurationStatus,"no_credentials_required");
    assert.equal(provider.connectionStatus,"public_access_not_tested");
    assert.equal(provider.collectorStatus,"implemented");
  }
});


test("integration catalogue reflects persisted OAuth and live collector evidence",()=>{
  const rows=getIntegrationCatalog({
    META_APP_ID:"app-id",META_APP_SECRET:"app-secret",
    GOOGLE_OAUTH_CLIENT_ID:"google-client",GOOGLE_OAUTH_CLIENT_SECRET:"google-secret"
  },{
    oauthConnections:{
      facebook:{accessTokenPresent:true,refreshTokenPresent:false,expiresAt:null},
      instagram:{accessTokenPresent:true,refreshTokenPresent:false,expiresAt:null},
      youtube:{accessTokenPresent:true,refreshTokenPresent:false,expiresAt:"2026-12-01T00:00:00.000Z"}
    },
    collectionRuns:{
      facebook:{status:"succeeded",startedAt:"2026-12-06T12:00:00.000Z",postsSeen:16,repliesSeen:0,errorsCount:0,coverageSummary:"16 Page posts returned; 0 matched the Oyo scope; 0 saved."},
      instagram:{status:"partial",startedAt:"2026-12-06T12:00:00.000Z",postsSeen:9,repliesSeen:0,errorsCount:1},
      youtube:{status:"partial",startedAt:"2026-12-06T12:00:00.000Z",postsSeen:0,repliesSeen:0,errorsCount:1},
      mastodon:{status:"succeeded",startedAt:"2026-12-06T12:00:00.000Z",postsSeen:0,repliesSeen:0,errorsCount:0},
      gdelt:{status:"failed",startedAt:"2026-12-06T12:00:00.000Z",postsSeen:0,repliesSeen:0,errorsCount:1},
      news_rss:{status:"succeeded",startedAt:"2026-12-06T12:00:00.000Z",postsSeen:10,repliesSeen:0,errorsCount:0}
    },
    blueskyLiveSearch:{status:"succeeded",lastCheckedAt:"2026-12-06T12:00:00.000Z",postsReturned:3,newPosts:1}
  });
  const byId=Object.fromEntries(rows.map(item=>[item.id,item]));
  assert.equal(byId.facebook.connectionStatus,"connected");
  assert.equal(byId.facebook.connected,true);
  assert.equal(byId.facebook.lastCollection.postsSeen,16);
  assert.match(byId.facebook.lastCollection.coverageSummary,/0 matched the Oyo scope/);
  assert.equal(byId.instagram.connectionStatus,"partial_access");
  assert.equal(byId.instagram.connected,true);
  assert.equal(byId.youtube.connectionStatus,"reauthorization_required");
  assert.equal(byId.youtube.connected,false);
  assert.equal(byId.bluesky.connectionStatus,"public_access_validated");
  assert.equal(byId.bluesky.lastCollection.postsSeen,3);
  assert.equal(byId.mastodon.connectionStatus,"public_access_validated");
  assert.equal(byId.gdelt.connectionStatus,"provider_unavailable");
  assert.equal(byId.news_rss.connectionStatus,"connected");
  assert.equal(byId.reddit.connectionStatus,"not_configured");
  assert.equal(JSON.stringify(byId).includes("app-secret"),false);
});


test("partial public-source collection remains visibly connected",()=>{
  const mastodon=getIntegrationCatalog({},{
    collectionRuns:{mastodon:{status:"partial",startedAt:"2026-12-06T12:00:00.000Z",postsSeen:2,repliesSeen:0,errorsCount:1}}
  }).find(item=>item.id==="mastodon");
  assert.equal(mastodon.connectionStatus,"public_access_partial");
  assert.equal(mastodon.connected,true);
});
