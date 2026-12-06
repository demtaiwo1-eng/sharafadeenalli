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
