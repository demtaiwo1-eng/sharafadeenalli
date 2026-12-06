const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const { Pool } = require("pg");
const webpush = require("web-push");
const { getIntegrationCatalog } = require("./integrations/catalog");
const { MONITORING_SCOPE } = require("./config/monitoring-scope");
const { aggregatePosts, buildReport } = require("./analytics/engine");
const { buildPerformanceReport } = require("./analytics/performance");
const { runAdapter } = require("./monitoring/adapters");
const { matchSubject, matchMonitoringScope } = require("./monitoring/subject-matcher");
const { createEditorialRouter } = require("./review/editorial");
const { createPresenceRouter } = require("./analytics/presence-kpi");
const { createPresenceEvidenceBridgeRouter } = require("./analytics/presence-evidence-bridge");
const { buildGeographyCoverage } = require("./monitoring/geography");
const { createMonitoringUrlRouter } = require("./monitoring/url-submissions");
const { createWorkforceRouter } = require("./workforce/router");
const { secureDatabaseUrl } = require("./config/database-url");

const app = express();
const port = Number(process.env.PORT || 8080);
const adminToken = process.env.ADMIN_API_TOKEN;
const origins = (process.env.CORS_ORIGIN || "").split(",").map(v => v.trim()).filter(Boolean);
const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: secureDatabaseUrl(process.env.DATABASE_URL, process.env.PGSSLMODE),
  ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: true },
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
}) : null;

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet());
app.use(cors({ origin(origin, cb) {
  if (!origin || origins.includes(origin)) return cb(null, true);
  return cb(new Error("Origin not allowed"));
}, methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization"] }));
app.use(express.json({ limit: "64kb", verify(req, res, buffer) { req.rawBody = Buffer.from(buffer); } }));
app.use("/v1", rateLimit({ windowMs: 60000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false }));

function dbRequired(req, res, next) {
  if (!pool) return res.status(503).json({ error: "database_not_configured" });
  next();
}
function pushConfigured() {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}
if (pushConfigured()) webpush.setVapidDetails(
  process.env.VAPID_SUBJECT || "https://demtaiwo1-eng.github.io/sharafadeenalli.github.io/",
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);
async function notifyPushSubscribers(post) {
  if (!pool || !pushConfigured()) return;
  const result = await pool.query("SELECT id, endpoint, p256dh, auth_secret FROM push_subscriptions");
  const payload = JSON.stringify({
    title: "New public discussion found",
    body: String(post.postText || "A new public source record was collected").slice(0, 180),
    url: validUrl(post.postUrl) ? post.postUrl : "https://demtaiwo1-eng.github.io/sharafadeenalli.github.io/"
  });
  await Promise.all(result.rows.map(async row => {
    try {
      await webpush.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth_secret } }, payload, { TTL: 3600, urgency: "normal" });
      await pool.query("UPDATE push_subscriptions SET last_seen_at=NOW() WHERE id=$1", [row.id]);
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) await pool.query("DELETE FROM push_subscriptions WHERE id=$1", [row.id]);
      else console.warn(JSON.stringify({ level:"warn", source:"web_push", status:error.statusCode || null, message:error.message }));
    }
  }));
}

function adminRequired(req, res, next) {
  if (!adminToken) return res.status(503).json({ error: "admin_auth_not_configured" });
  const token = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(token), b = Buffer.from(adminToken);
  if (a.length !== b.length || !require("node:crypto").timingSafeEqual(a, b)) return res.status(401).json({ error: "unauthorized" });
  next();
}
app.use("/v1/admin/editorial", adminRequired, createEditorialRouter({ express, pool }));
app.use("/v1/admin/presence", adminRequired, createPresenceRouter({ express, pool }));
app.use("/v1/admin/presence", adminRequired, createPresenceEvidenceBridgeRouter({ express, pool }));
app.use("/v1/workforce/login", rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false }));
app.use("/v1/workforce/bootstrap", rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: "draft-7", legacyHeaders: false }));
app.use("/v1/workforce/mfa/setup", rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: "draft-7", legacyHeaders: false }));
app.use("/v1/workforce/mfa/enable", rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false }));
app.use("/v1/workforce", dbRequired, createWorkforceRouter({ express, pool, bootstrapToken: adminToken }));
function validUrl(value) {
  try { const u = new URL(value); return ["http:", "https:"].includes(u.protocol); } catch { return false; }
}


let sourceSyncBusy = false;
const KEYWORD_STOPWORDS = new Set(("a an the and or but if then of to in on at for from by with as is are was were be been being it its this that these those i we you they he she them our your their my me us not no yes do does did have has had can could would should will may might about into over under after before than too very just also so such there here what when where why how who which while per via de la el en ni ati fun si ko mo o".split(/\s+/)));
function extractTextTerms(value) {
  const text = String(value || "");
  const hashtags = [...text.matchAll(/(^|[^\p{L}\p{N}_])(#[\p{L}\p{N}_]{2,100})/gu)].map(m => m[2]).filter(tag => /\p{L}/u.test(tag.slice(1)));
  const words = (text.toLocaleLowerCase("en-NG").match(/[\p{L}\p{N}][\p{L}\p{N}'’-]{1,48}/gu) || [])
    .map(word => word.replace(/^['’-]+|['’-]+$/g, ""))
    .filter(word => word.length > 2 && !KEYWORD_STOPWORDS.has(word) && !/^\d+$/.test(word));
  const counts = new Map();
  for (const word of words) counts.set("word:" + word, (counts.get("word:" + word) || 0) + 1);
  for (let i = 0; i < words.length - 1; i++) {
    if (KEYWORD_STOPWORDS.has(words[i]) || KEYWORD_STOPWORDS.has(words[i + 1])) continue;
    const phrase = words[i] + " " + words[i + 1];
    counts.set("phrase:" + phrase, (counts.get("phrase:" + phrase) || 0) + 1);
  }
  for (const tag of hashtags) counts.set("hashtag:" + tag.toLowerCase(), (counts.get("hashtag:" + tag.toLowerCase()) || 0) + 1);
  return [...counts.entries()].map(([key, occurrences]) => {
    const split = key.indexOf(":");
    return { termType: key.slice(0, split), normalized: key.slice(split + 1), occurrences };
  });
}
async function indexPostTerms(postId, platform, text) {
  const terms = extractTextTerms(text);
  for (const term of terms) {
    const keyword = term.normalized.slice(0, 160);
    await pool.query(
      "INSERT INTO post_keywords (source_post_id, platform, keyword, normalized_keyword, term_type, occurrences) VALUES ($1,$2,$3,$3,$4,$5) ON CONFLICT (source_post_id, normalized_keyword, term_type) WHERE source_post_id IS NOT NULL DO UPDATE SET occurrences=EXCLUDED.occurrences, extracted_at=NOW()",
      [postId, platform, keyword, term.termType, term.occurrences]
    );
    if (term.termType === "hashtag") {
      const label = "#" + keyword.replace(/^#/, "");
      await pool.query(
        "INSERT INTO discovered_hashtags (platform, hashtag, normalized_hashtag, source_post_id, occurrence_count) VALUES ($1,$2,$3,$4,$5)",
        [platform, label, term.normalized.replace(/^#/, ""), postId, term.occurrences]
      );
    }
  }
}
async function storeSocialPost({ platform, externalId, postUrl, authorHandle, authorId = null, postText, publishedAt, queryMatched = false, collectionMethod = "scheduled_api", matchResult = null }) {
  const match = matchMonitoringScope(postText, authorHandle);
  if (!match.matched || match.confidence < 0.78 || !postUrl || !publishedAt) return null;
  const matchedPhrase = [match.firstNameVariant, match.surname].filter(Boolean).join(" ") || match.firstNameVariant || match.oyoTerm || null;
  const matchedHashtags = [...String(postText).matchAll(/(^|[^\p{L}\p{N}_])(#[\p{L}\p{N}_]{2,100})/gu)].map(match => match[2].toLowerCase());
  const result = await pool.query(
    "INSERT INTO social_posts (platform, external_id, post_url, author_handle, post_text, published_at, matched_hashtags, source_author_id, matched_phrase, match_reason, match_confidence, collection_method, collected_at) VALUES ($1,$2,$3,$4,$5,$6,$7::TEXT[],$8,$9,$10,$11,$12,NOW()) ON CONFLICT DO NOTHING RETURNING id",
    [platform, externalId, postUrl, String(authorHandle || "").slice(0,160), postText, publishedAt, matchedHashtags, authorId || null, matchedPhrase, String(match.matchType || "matched").slice(0,80), Number(match.confidence || 0), String(collectionMethod || "scheduled_api").slice(0,40)]
  );
  if (result.rowCount === 1) {
    await indexPostTerms(result.rows[0].id, platform, postText);
    void notifyPushSubscribers({ postText, postUrl });
    return result.rows[0].id;
  }
  // Existing parent posts must still be resolvable so later collection cycles
  // can attach newly published replies to the original post.
  const existing = await pool.query(
    "SELECT id FROM social_posts WHERE platform=$1 AND external_id=$2 LIMIT 1",
    [platform, externalId]
  );
  return existing.rows[0]?.id || null;
}
let keywordBackfillBusy = false;
async function backfillUnindexedPostTerms() {
  if (!pool || keywordBackfillBusy) return;
  keywordBackfillBusy = true;
  try {
    const result = await pool.query(
      "SELECT p.id, p.platform, p.post_text FROM social_posts p WHERE NOT EXISTS (SELECT 1 FROM post_keywords k WHERE k.source_post_id=p.id) ORDER BY p.published_at DESC LIMIT 10"
    );
    for (const post of result.rows) await indexPostTerms(post.id, post.platform, post.post_text);
  } catch (error) {
    console.warn(JSON.stringify({ level: "warn", source: "keyword_backfill", message: error.message }));
  } finally {
    keywordBackfillBusy = false;
  }
}
async function storeBlueskyThreadNode(node, rootPostId, parentExternalId, depth) {
  if (!node?.post?.uri || depth > 6) return 0;
  const post = node.post;
  const text = post.record?.text || "";
  const externalId = post.uri;
  const rkey = externalId.split("/").pop();
  const author = post.author?.handle || post.author?.did || "";
  const url = "https://bsky.app/profile/" + encodeURIComponent(author) + "/post/" + encodeURIComponent(rkey);
  const inserted = await pool.query(
    "INSERT INTO social_threads (platform, external_id, root_post_id, parent_external_id, thread_depth, post_url, author_handle, content, published_at, source_payload) VALUES ('bluesky',$1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) ON CONFLICT (platform, external_id) DO NOTHING RETURNING id",
    [externalId, rootPostId, parentExternalId, depth, url, String(author).slice(0,160), text, post.record?.createdAt || post.indexedAt || null, JSON.stringify({ replyCount: post.replyCount || 0 })]
  );
  let saved = 0;
  if (inserted.rowCount) {
    saved++;
    const threadId = inserted.rows[0].id;
    for (const term of extractTextTerms(text)) {
      const keyword = term.normalized.slice(0,160);
      await pool.query(
        "INSERT INTO post_keywords (source_thread_id, platform, keyword, normalized_keyword, term_type, occurrences) VALUES ($1,'bluesky',$2,$2,$3,$4) ON CONFLICT (source_thread_id, normalized_keyword, term_type) WHERE source_thread_id IS NOT NULL DO UPDATE SET occurrences=EXCLUDED.occurrences, extracted_at=NOW()",
        [threadId, keyword, term.termType, term.occurrences]
      );
      if (term.termType === "hashtag") {
        await pool.query(
          "INSERT INTO discovered_hashtags (platform, hashtag, normalized_hashtag, source_thread_id, occurrence_count) VALUES ('bluesky',$1,$2,$3,$4)",
          ["#" + keyword.replace(/^#/, ""), term.normalized.replace(/^#/, ""), threadId, term.occurrences]
        );
      }
    }
  }
  for (const child of (node.replies || [])) {
    saved += await storeBlueskyThreadNode(child, rootPostId, externalId, depth + 1);
  }
  return saved;
}
async function syncBlueskyThread(uri, rootPostId) {
  try {
    const url = "https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=" + encodeURIComponent(uri) + "&depth=6&parentHeight=0";
    const response = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { Accept: "application/json" } });
    if (!response.ok) return 0;
    const data = await response.json();
    let saved = 0;
    for (const reply of (data.thread?.replies || [])) saved += await storeBlueskyThreadNode(reply, rootPostId, uri, 1);
    return saved;
  } catch (error) {
    console.warn(JSON.stringify({ level: "warn", source: "bluesky_thread", message: error.message }));
    return 0;
  }
}
async function storeExternalReply(reply, rootPostId, platform, parentExternalId) {
  if (!reply?.id || !reply.text) return false;
  const depth = Math.min(Math.max(Number(reply.depth || 1), 1), 100);
  const result = await pool.query(
    "INSERT INTO social_threads (platform, external_id, root_post_id, parent_external_id, thread_depth, post_url, author_handle, content, published_at, source_payload) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) ON CONFLICT (platform, external_id) DO NOTHING RETURNING id",
    [platform, String(reply.id).slice(0,240), rootPostId, String(reply.parentId || parentExternalId || "").slice(0,240), depth, validUrl(reply.url) ? reply.url : null, String(reply.author || "").slice(0,160), String(reply.text).slice(0,12000), reply.publishedAt && !Number.isNaN(Date.parse(reply.publishedAt)) ? reply.publishedAt : null, JSON.stringify({ collectedBy:"official_or_public_api_adapter" })]
  );
  if (!result.rowCount) return false;
  const threadId=result.rows[0].id;
  for (const term of extractTextTerms(reply.text)) {
    const keyword=term.normalized.slice(0,160);
    await pool.query(
      "INSERT INTO post_keywords (source_thread_id, platform, keyword, normalized_keyword, term_type, occurrences) VALUES ($1,$2,$3,$3,$4,$5) ON CONFLICT (source_thread_id, normalized_keyword, term_type) WHERE source_thread_id IS NOT NULL DO UPDATE SET occurrences=EXCLUDED.occurrences, extracted_at=NOW()",
      [threadId, platform, keyword, term.termType, term.occurrences]
    );
    if(term.termType==="hashtag") await pool.query(
      "INSERT INTO discovered_hashtags (platform, hashtag, normalized_hashtag, source_thread_id, occurrence_count) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
      [platform,"#"+keyword.replace(/^#/,""),term.normalized.replace(/^#/,""),threadId,term.occurrences]
    );
  }
  return true;
}

async function getOAuthAccessToken(provider) {
  if(!pool)return null;
  const result=await pool.query("SELECT access_token_ciphertext,refresh_token_ciphertext,expires_at FROM oauth_connections WHERE provider=$1",[provider]);
  if(!result.rowCount)return null;
  const row=result.rows[0];
  const expired=row.expires_at && new Date(row.expires_at).getTime()<Date.now()+120000;
  if(!expired)return decryptSecret(row.access_token_ciphertext);
  if(!row.refresh_token_ciphertext){
    console.warn(JSON.stringify({level:"warn",source:"oauth",provider,message:"oauth_reauthorization_required"}));
    return null;
  }
  const p=OAUTH_PROVIDERS[provider];
  if(!p)return decryptSecret(row.access_token_ciphertext);
  const refreshToken=decryptSecret(row.refresh_token_ciphertext);
  const body=new URLSearchParams({grant_type:"refresh_token",refresh_token:refreshToken});
  if(provider==="tiktok")body.set("client_key",process.env[p.client]);else body.set("client_id",process.env[p.client]);
  if(process.env[p.secret])body.set("client_secret",process.env[p.secret]);
  const headers={"Content-Type":"application/x-www-form-urlencoded",Accept:"application/json"};
  if(p.auth==="basic"&&process.env[p.secret])headers.Authorization="Basic "+Buffer.from(process.env[p.client]+":"+process.env[p.secret]).toString("base64");
  const response=await fetch(p.token,{method:"POST",headers,body,signal:AbortSignal.timeout(12000)});
  const tokenEnvelope=await response.json().catch(()=>({}));
  const token=provider==="tiktok"?(tokenEnvelope.data||{}):tokenEnvelope;
  if(!response.ok||!token.access_token)throw new Error(provider+"_oauth_refresh_failed");
  const expiresAt=token.expires_in?new Date(Date.now()+Number(token.expires_in)*1000).toISOString():null;
  await pool.query("UPDATE oauth_connections SET access_token_ciphertext=$2,refresh_token_ciphertext=$3,expires_at=$4,updated_at=NOW() WHERE provider=$1",
    [provider,encryptSecret(token.access_token),token.refresh_token?encryptSecret(token.refresh_token):row.refresh_token_ciphertext,expiresAt]);
  return token.access_token;
}

async function runConfiguredAdapter(name) {
  const started=await pool.query(
    "INSERT INTO collection_runs (platform, collection_type, query_label, status, coverage_note) VALUES ($1,$2,$3,'running','Adapter collection started; coverage is limited to configured provider permissions and API results.') RETURNING id",
    [name, name==="news_rss" ? "rss" : "search", "Sarafadeen / Sarafadeen Alli"]
  );
  const runId=started.rows[0].id;
  let seen=0, replies=0, errors=0, status="succeeded", note="";
  try {
    const oauthToken=await getOAuthAccessToken(name);
    let skipVideoIds=[];
    let skipPostIds=[];
    if(name==="youtube") {
      // Use recent collection diagnostics as a retry ledger; no database migration required.
      const recent=await pool.query(
        "SELECT coverage_note FROM collection_runs WHERE platform='youtube' AND started_at > NOW()-INTERVAL '24 hours' ORDER BY started_at DESC LIMIT 12"
      );
      const attempted=new Set();
      for(const row of recent.rows) {
        try {
          const parsed=JSON.parse(row.coverage_note||"{}");
          for(const id of parsed.diagnostics?.commentVideoIdsAttempted||[]) attempted.add(String(id));
        } catch {}
      }
      skipVideoIds=[...attempted];
      const latest=await pool.query(
        "SELECT status, finished_at FROM collection_runs WHERE platform='youtube' AND id<>$1 ORDER BY started_at DESC LIMIT 1", [runId]
      );
      const last=latest.rows[0];
      if(last?.status==="rate_limited" && last.finished_at && Date.now()-new Date(last.finished_at).getTime()<60*60*1000) {
        await pool.query("UPDATE collection_runs SET finished_at=NOW(),status='rate_limited',coverage_note=$2 WHERE id=$1",
          [runId,"YouTube collection paused by a 60-minute quota backoff; previous rate-limit response is still cooling down."]);
        return {platform:name,status:"rate_limited",postsSeen:0,repliesSeen:0,errors:0,note:"YouTube quota cooldown active"};
      }
    } else if(name==="facebook" || name==="instagram") {
      // Rotate through matching Page posts/media instead of re-reading the newest items forever.
      const recent=await pool.query(
        "SELECT coverage_note FROM collection_runs WHERE platform=$1 AND started_at>NOW()-INTERVAL '24 hours' ORDER BY started_at DESC LIMIT 24",
        [name]
      );
      const attempted=new Set();
      for(const row of recent.rows) {
        try {
          const parsed=JSON.parse(row.coverage_note||"{}");
          for(const id of parsed.diagnostics?.commentPostIdsAttempted||[]) attempted.add(String(id));
        } catch {}
      }
      skipPostIds=[...attempted];
    }
    const result=await runAdapter(name,{accessToken:oauthToken,skipVideoIds,skipPostIds});
    note=result.note || "";
    const providerDiagnostics = ["facebook","instagram","youtube"].includes(name) ? (result.diagnostics || null) : null;
    // Refresh the saved Meta scope list from /me/permissions on every collection run.
    // This also repairs older connections whose token response stored an empty scopes array.
    if(["facebook","instagram"].includes(name) && Array.isArray(providerDiagnostics?.grantedPermissions)) {
      await pool.query(
        "UPDATE oauth_connections SET scopes=$2::text[] WHERE provider=$1 AND scopes IS DISTINCT FROM $2::text[]",
        [name,providerDiagnostics.grantedPermissions]
      );
    }
    for(const item of result.posts || []) {
      if(!item.url || !validUrl(item.url) || !item.publishedAt || Number.isNaN(Date.parse(item.publishedAt))) continue;
      const rootId=await storeSocialPost({
        platform:name, externalId:String(item.id || item.url).slice(0,240), postUrl:item.url,
        authorHandle:item.author || "", authorId:item.authorId || null, postText:item.text || "", publishedAt:item.publishedAt, queryMatched: item.queryMatched === true
      });
      if(rootId) seen++;
      if(rootId) for(const reply of item.replies || []) {
        if(await storeExternalReply(reply,rootId,name,item.id)) replies++;
      }
    }
    if(!result.configured) status="partial";
    if(providerDiagnostics) {
      const providerErrors = Number(providerDiagnostics.pagesWithErrors || providerDiagnostics.accountsWithErrors || providerDiagnostics.publicPageErrors || providerDiagnostics.insightsErrors || providerDiagnostics.commentFetchErrors || 0);
      errors += providerErrors;
      const hasProviderErrors = Boolean(providerDiagnostics.errorClass || providerErrors);
      const hasMissingAccess = ["facebook","instagram"].includes(name) && Boolean(providerDiagnostics.missingPermissions?.length || providerDiagnostics.missingCommentPermissions?.length || (name==="facebook" && providerDiagnostics.pagesFound===0) || (name==="instagram" && providerDiagnostics.linkedInstagramAccounts===0));
      if(hasProviderErrors || hasMissingAccess) status="partial";
      if(name==="youtube" && Number(providerDiagnostics.lastCommentError?.httpStatus)===429) status="rate_limited";
      note=JSON.stringify({adapterNote:note,diagnostics:providerDiagnostics});
    }
  } catch(error) {
    errors++;
    status=error.status===429 ? "rate_limited" : "failed";
    note=error.message;
    console.warn(JSON.stringify({level:"warn",source:name,message:error.message,status:error.status || null}));
  }
  await pool.query(
    "UPDATE collection_runs SET finished_at=NOW(), status=$2, posts_seen=$3, replies_seen=$4, errors_count=$5, error_class=$6, coverage_note=$7 WHERE id=$1",
    [runId,status,seen,replies,errors,errors ? (status==="rate_limited" ? "rate_limit" : "provider_error") : null,note.slice(0,2000)]
  );
  return { platform:name,status,postsSeen:seen,repliesSeen:replies,errors,note };
}
async function syncConfiguredAdapters() {
  const results=[];
  for(const name of ["youtube","facebook","instagram","reddit","mastodon","news_rss","gdelt"]) results.push(await runConfiguredAdapter(name));
  return results;
}

async function withCollectionRun(platform, collectionType, collector) {
  const started=await pool.query(
    "INSERT INTO collection_runs (platform, collection_type, query_label, status, coverage_note) VALUES ($1,$2,$3,'running','Collection started; provider permissions and result limits apply.') RETURNING id",
    [platform,collectionType,"Sarafadeen / Sarafadeen Alli"]
  );
  const runId=started.rows[0].id;
  try {
    const result=await collector();
    const status=result.configured===false ? "partial" : "succeeded";
    await pool.query(
      "UPDATE collection_runs SET finished_at=NOW(),status=$2,posts_seen=$3,replies_seen=$4,errors_count=0,coverage_note=$5 WHERE id=$1",
      [runId,status,result.postsSeen||0,result.repliesSeen||0,String(result.note||"").slice(0,2000)]
    );
  } catch(error) {
    const status=error.status===429 ? "rate_limited" : "failed";
    await pool.query(
      "UPDATE collection_runs SET finished_at=NOW(),status=$2,errors_count=1,error_class=$3,coverage_note=$4 WHERE id=$1",
      [runId,status,status==="rate_limited"?"rate_limit":"provider_error",String(error.message).slice(0,2000)]
    );
    console.warn(JSON.stringify({level:"warn",source:platform,message:error.message,status:error.status||null}));
  }
}
async function syncPublicSources() {
  if (!pool || sourceSyncBusy) return;
  sourceSyncBusy = true;
  try {
    await syncConfiguredAdapters();
  } catch (error) {
    console.warn(JSON.stringify({level:"warn",source:"public_source_sync",message:error.message}));
  } finally {
    sourceSyncBusy = false;
  }
}


let fastPublicSearchBusy=false;
let fastPublicSearchBackoffUntil=0;
let fastPublicSearchBackoffMs=10000;
let fastPublicSearchLast={status:"starting",lastCheckedAt:null,postsReturned:0,newPosts:0,error:null};
async function runFastPublicSearch(){
  if(!pool||fastPublicSearchBusy||Date.now()<fastPublicSearchBackoffUntil)return;
  fastPublicSearchBusy=true;
  const startedAt=new Date();
  fastPublicSearchLast={...fastPublicSearchLast,status:"running",lastCheckedAt:startedAt.toISOString(),error:null};
  try{
    const result=await runAdapter("bluesky");
    if(!result.configured){
      fastPublicSearchLast={status:"not_configured",lastCheckedAt:new Date().toISOString(),postsReturned:0,newPosts:0,error:null,note:result.note||"The public Bluesky search endpoint is not currently available."};
      return;
    }
    for(const item of (result.posts||[])){
      if(!item.url||!validUrl(item.url)||!item.publishedAt||Number.isNaN(Date.parse(item.publishedAt)))continue;
      await storeSocialPost({platform:"bluesky",externalId:String(item.id||item.url).slice(0,240),postUrl:item.url,authorHandle:item.author||"",postText:item.text||"",publishedAt:item.publishedAt,queryMatched:true});
    }
    const count=await pool.query("SELECT COUNT(*)::int AS added FROM social_posts WHERE platform='bluesky' AND ingested_at >= $1",[startedAt.toISOString()]);
    fastPublicSearchBackoffMs=10000;
    fastPublicSearchBackoffUntil=0;
    fastPublicSearchLast={status:"succeeded",lastCheckedAt:new Date().toISOString(),postsReturned:(result.posts||[]).length,newPosts:Number(count.rows[0]?.added||0),error:null,note:result.note||""};
  }catch(error){
    const limited=Number(error.status)===429;
    const shouldBackoff=limited||Number(error.status)===403||Number(error.status)>=500||!Number(error.status);
    if(shouldBackoff){fastPublicSearchBackoffUntil=Date.now()+fastPublicSearchBackoffMs;fastPublicSearchBackoffMs=Math.min(fastPublicSearchBackoffMs*2,5*60*1000);}
    fastPublicSearchLast={status:limited?"rate_limited":"failed",lastCheckedAt:new Date().toISOString(),postsReturned:0,newPosts:0,error:String(error.message||"public_search_failed").slice(0,160),retryAfterMs:Math.max(0,fastPublicSearchBackoffUntil-Date.now())};
    console.warn(JSON.stringify({level:"warn",source:"fast_public_search",status:limited?429:null,message:fastPublicSearchLast.error}));
  }finally{fastPublicSearchBusy=false;}
}

const META_WEBHOOK_CALLBACK_URL="https://camptech-oyo-api.onrender.com/v1/webhooks/meta";
app.get("/v1/monitoring/webhook-readiness",(req,res)=>{
  res.set("Cache-Control","no-store");
  res.json({
    callbackUrl:META_WEBHOOK_CALLBACK_URL,
    verificationTokenConfigured:Boolean(process.env.META_WEBHOOK_VERIFY_TOKEN),
    appSecretConfigured:Boolean(process.env.META_APP_SECRET),
    systemUserTokenConfigured:Boolean(process.env.META_SYSTEM_USER_TOKEN),
    supportedObjects:["page","instagram","whatsapp_business_account"],
    whatsappSubscriptions:["messages"],
    requiredWhatsAppPermissions:["whatsapp_business_management","whatsapp_business_messaging"],
    pageSubscriptions:["feed"],
    instagramSubscriptions:["comments","mentions"],
    requiredPagePermissions:["pages_show_list","pages_manage_metadata"],
    requiredInstagramPermissions:["instagram_manage_comments","pages_manage_metadata"],
    note:"Meta must verify this callback and each Page/professional account must be subscribed in the Meta app. Webhook events trigger a fresh permitted collector run; they do not grant access by themselves."
  });
});
app.get("/v1/webhooks/meta",(req,res)=>{
  const mode=String(req.query["hub.mode"]||"");
  const token=String(req.query["hub.verify_token"]||"");
  const challenge=String(req.query["hub.challenge"]||"");
  const expected=String(process.env.META_WEBHOOK_VERIFY_TOKEN||"");
  if(mode==="subscribe" && expected && token===expected && challenge.length<=500) return res.status(200).type("text/plain").send(challenge);
  return res.sendStatus(403);
});
app.post("/v1/webhooks/meta",dbRequired,async(req,res,next)=>{
  const secret=String(process.env.META_APP_SECRET||"");
  const signature=String(req.get("x-hub-signature-256")||"");
  if(!secret||!req.rawBody||!/^sha256=[a-f0-9]{64}$/i.test(signature))return res.sendStatus(401);
  const expected="sha256="+require("node:crypto").createHmac("sha256",secret).update(req.rawBody).digest("hex");
  const supplied=Buffer.from(signature,"utf8"),calculated=Buffer.from(expected,"utf8");
  if(supplied.length!==calculated.length||!require("node:crypto").timingSafeEqual(supplied,calculated))return res.sendStatus(401);
  try {
    const object=String(req.body?.object||"");
    if(object==="whatsapp_business_account") {
      const eventHash=require("node:crypto").createHash("sha256").update(req.rawBody).digest("hex");
      await pool.query("INSERT INTO whatsapp_webhook_events(event_hash,object_type,field_name,payload) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(event_hash) DO NOTHING",
        [eventHash,object,String(req.body?.entry?.[0]?.changes?.[0]?.field||"messages"),JSON.stringify(req.body)]);
      for(const entry of (req.body?.entry||[])) for(const change of (entry.changes||[])) {
        const value=change.value||{};
        const phoneNumberId=String(value.metadata?.phone_number_id||"").slice(0,40);
        for(const contact of (value.contacts||[])) {
          const waId=String(contact.wa_id||"").replace(/[^0-9]/g,"").slice(0,32);
          if(waId) await pool.query("INSERT INTO whatsapp_contacts(wa_id,profile_name) VALUES($1,$2) ON CONFLICT(wa_id) DO UPDATE SET profile_name=COALESCE(EXCLUDED.profile_name,whatsapp_contacts.profile_name),updated_at=NOW()",
            [waId,String(contact.profile?.name||"").slice(0,160)||null]);
        }
        for(const message of (value.messages||[])) {
          const waId=String(message.from||"").replace(/[^0-9]/g,"").slice(0,32);
          if(!waId||!phoneNumberId||!message.id) continue;
          const contact=(value.contacts||[]).find(item=>String(item.wa_id||"")===waId);
          await pool.query("INSERT INTO whatsapp_contacts(wa_id,profile_name) VALUES($1,$2) ON CONFLICT(wa_id) DO UPDATE SET profile_name=COALESCE(EXCLUDED.profile_name,whatsapp_contacts.profile_name),updated_at=NOW()",
            [waId,String(contact?.profile?.name||"").slice(0,160)||null]);
          const at=message.timestamp?new Date(Number(message.timestamp)*1000).toISOString():new Date().toISOString();
          const conversation=await pool.query("INSERT INTO whatsapp_conversations(wa_id,phone_number_id,last_message_at) VALUES($1,$2,$3) ON CONFLICT(wa_id,phone_number_id) DO UPDATE SET last_message_at=GREATEST(whatsapp_conversations.last_message_at,EXCLUDED.last_message_at),updated_at=NOW() RETURNING id",
            [waId,phoneNumberId,at]);
          const body=String(message.text?.body||message.button?.text||message.interactive?.button_reply?.title||message.interactive?.list_reply?.title||message.image?.caption||message.document?.caption||message.video?.caption||"").slice(0,12000);
          await pool.query("INSERT INTO whatsapp_messages(conversation_id,meta_message_id,direction,message_type,text_body,media_id,delivery_status,message_at,raw_payload) VALUES($1,$2,'inbound',$3,$4,$5,'received',$6,$7::jsonb) ON CONFLICT(meta_message_id) DO NOTHING",
            [conversation.rows[0].id,String(message.id).slice(0,180),String(message.type||"unknown").slice(0,32),body,String(message.image?.id||message.document?.id||message.video?.id||message.audio?.id||"").slice(0,180)||null,at,JSON.stringify(message)]);
        }
        for(const status of (value.statuses||[])) {
          if(!status.id) continue;
          await pool.query("UPDATE whatsapp_messages SET delivery_status=$2,error_code=$3 WHERE meta_message_id=$1",
            [String(status.id),String(status.status||"unknown").slice(0,24),String(status.errors?.[0]?.code||"").slice(0,80)||null]);
        }
      }
      return res.status(200).json({received:true,provider:"whatsapp",stored:true});
    }
    const provider=object==="instagram"?"instagram":object==="page"?"facebook":null;
    if(!provider)return res.status(200).json({received:true,ignored:true,reason:"unsupported_object"});
    if(sourceSyncBusy)return res.status(200).json({received:true,collectionStarted:false,reason:"collection_already_running"});
    sourceSyncBusy=true;
    res.status(200).json({received:true,collectionStarted:true,provider});
    void runConfiguredAdapter(provider).catch(error=>console.warn(JSON.stringify({level:"warn",source:"meta_webhook_collection",provider,message:error.message}))).finally(()=>{sourceSyncBusy=false;});
  } catch(error) { next(error); }
});


app.get("/v1/monitoring/live-search-status",(req,res)=>{
  res.set("Cache-Control","no-store");
  res.json({...fastPublicSearchLast,intervalMs:10000,source:"Bluesky public search",note:"The rapid scanner covers public Bluesky search results only. Other platforms depend on their own API permissions, webhooks, collection schedules and quotas."});
});

app.post("/v1/admin/monitoring/research/import", dbRequired, adminRequired, async (req, res, next) => {
  try {
    const documents = Array.isArray(req.body?.documents) ? req.body.documents.slice(0, 10) : [];
    const terms = Array.isArray(req.body?.terms) ? req.body.terms.slice(0, 100) : [];
    let insertedDocuments = 0;
    let refreshedDocuments = 0;
    let savedTerms = 0;
    for (const item of documents) {
      let url;
      try { url = new URL(String(item.url || "")); } catch { continue; }
      if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.href.length > 2048) continue;
      const canonicalUrl = url.origin + (url.pathname.replace(/\/$/, "") || "/");
      const body = String(item.bodyText || "").slice(0, 9000);
      if (body.length < 100) continue;
      const title = String(item.title || "").slice(0, 500);
      const snippet = String(item.snippet || "").slice(0, 1200);
      const publishedAt = item.publishedAt && !Number.isNaN(Date.parse(item.publishedAt)) ? new Date(item.publishedAt).toISOString() : null;
      const hash = /^[a-f0-9]{64}$/i.test(String(item.contentHash || "")) ? String(item.contentHash).toLowerCase() : require("node:crypto").createHash("sha256").update(body.toLowerCase()).digest("hex");
      const queries = [...new Set((Array.isArray(item.searchQueries) ? item.searchQueries : []).map(x => String(x).slice(0, 120)).filter(Boolean))].slice(0, 10);
      const saved = await pool.query(
        "INSERT INTO research_documents (canonical_url,title,snippet,body_text,source_domain,published_at,content_hash,search_queries) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::text[]) ON CONFLICT (canonical_url) DO UPDATE SET last_seen_at=NOW(), title=COALESCE(NULLIF(research_documents.title,''),EXCLUDED.title), snippet=COALESCE(NULLIF(research_documents.snippet,''),EXCLUDED.snippet), body_text=CASE WHEN length(research_documents.body_text)<100 THEN EXCLUDED.body_text ELSE research_documents.body_text END, search_queries=ARRAY(SELECT DISTINCT term FROM unnest(research_documents.search_queries || EXCLUDED.search_queries) AS t(term)) RETURNING (xmax=0) AS inserted",
        [canonicalUrl,title,snippet,body,url.hostname.toLowerCase(),publishedAt,hash,queries]
      );
      if (saved.rows[0]?.inserted) insertedDocuments++; else refreshedDocuments++;
    }
    for (const item of terms) {
      const display = String(item.term || "").trim().replace(/\s+/g, " ").slice(0, 120);
      const normalized = display.toLocaleLowerCase("en-NG");
      if (normalized.length < 3) continue;
      const parent = String(item.parent || "").slice(0, 120);
      const method = String(item.method || "search_result").slice(0, 60);
      await pool.query(
        "INSERT INTO discovered_search_terms (normalized_term,display_term,parent_term,discovery_method) VALUES ($1,$2,$3,$4) ON CONFLICT (normalized_term) DO UPDATE SET evidence_count=discovered_search_terms.evidence_count+1,last_seen_at=NOW()",
        [normalized,display,parent,method]
      );
      savedTerms++;
    }
    res.status(202).json({ accepted:true, insertedDocuments, refreshedDocuments, savedTerms, generatedAt:new Date().toISOString(), note:"New web discoveries remain needs_review and are not automatically published as verified news." });
  } catch (error) { next(error); }
});

app.get("/v1/monitoring/research/summary", dbRequired, async (req,res,next) => {
  try {
    const days=Math.min(Math.max(Number.parseInt(req.query.days,10)||30,1),180);
    const [totals,sources,terms,recent]=await Promise.all([
      pool.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE review_status='needs_review')::int AS needs_review, COUNT(*) FILTER (WHERE review_status='verified')::int AS verified FROM research_documents"),
      pool.query("SELECT source_domain AS source, COUNT(*)::int AS records FROM research_documents WHERE last_seen_at>=NOW()-($1::int*INTERVAL '1 day') GROUP BY source_domain ORDER BY records DESC LIMIT 15",[days]),
      pool.query("SELECT display_term AS term,evidence_count AS occurrences FROM discovered_search_terms ORDER BY evidence_count DESC,last_seen_at DESC LIMIT 20"),
      pool.query("SELECT COUNT(*)::int AS records FROM research_documents WHERE first_seen_at>=NOW()-($1::int*INTERVAL '1 day')",[days])
    ]);
    res.set("Cache-Control","no-store");
    res.json({generatedAt:new Date().toISOString(),periodDays:days,totals:totals.rows[0],newRecordsInPeriod:recent.rows[0].records,sources:sources.rows,discoveredTerms:terms.rows,note:"Search-index discoveries are unverified leads until reviewed; they are excluded from verified public updates by default."});
  } catch(error){next(error);}
});

app.get("/v1/monitoring/geography", dbRequired, async (req,res,next) => {
  try {
    const days=Math.min(Math.max(Number.parseInt(req.query.days,10)||180,1),365);
    const result=await pool.query(
      "SELECT id::text AS id,'social_post' AS record_type,post_text AS text,published_at FROM social_posts WHERE published_at >= NOW()-($1::int*INTERVAL '1 day') AND verification_status <> 'excluded' UNION ALL SELECT id::text,'social_thread',content,COALESCE(published_at,ingested_at) AS published_at FROM social_threads WHERE COALESCE(published_at,ingested_at) >= NOW()-($1::int*INTERVAL '1 day') UNION ALL SELECT id::text,'public_update',title || ' ' || summary,published_at FROM public_updates WHERE status='published' AND published_at >= NOW()-($1::int*INTERVAL '1 day') ORDER BY published_at DESC NULLS LAST LIMIT 5000",
      [days]
    );
    res.set("Cache-Control","no-store");
    res.json(buildGeographyCoverage(result.rows,days,new Date().toISOString()));
  } catch(error) { next(error); }
});

app.get("/v1/monitoring/scope", (req, res) => {
  res.set("Cache-Control", "public, max-age=300");
  res.json({ scope: MONITORING_SCOPE, generatedAt: new Date().toISOString() });
});

async function loadIntegrationRuntimeStatus() {
  if (!pool) return {};
  const [runsResult, oauthResult] = await Promise.all([
    pool.query("SELECT DISTINCT ON (platform) platform,status,started_at,posts_seen,replies_seen,errors_count,error_class,coverage_note FROM collection_runs ORDER BY platform,started_at DESC").catch(() => ({ rows: [] })),
    pool.query("SELECT provider,(access_token_ciphertext IS NOT NULL AND access_token_ciphertext<>'') AS access_token_present,(refresh_token_ciphertext IS NOT NULL AND refresh_token_ciphertext<>'') AS refresh_token_present,expires_at FROM oauth_connections").catch(() => ({ rows: [] }))
  ]);
  const collectionRuns = Object.fromEntries((runsResult.rows || []).map(row => {
    const rawNote=String(row.coverage_note||"");
    let diagnostics={};
    try { diagnostics=JSON.parse(rawNote).diagnostics||{}; } catch {}
    let coverageSummary="";
    if(row.platform==="facebook"&&diagnostics.apiPostsReturned!==undefined){
      coverageSummary=String(diagnostics.apiPostsReturned)+" Page posts returned; "+String(diagnostics.postsMatchingOyo||0)+" matched the Oyo scope; "+String(diagnostics.postsCollected||0)+" saved.";
    }else if(row.platform==="instagram"&&diagnostics.mediaReturned!==undefined){
      coverageSummary=String(diagnostics.mediaReturned)+" media items returned; "+String(diagnostics.mediaMatchingOyo||0)+" matched the Oyo scope.";
      if(Array.isArray(diagnostics.missingCommentPermissions)&&diagnostics.missingCommentPermissions.length)coverageSummary+=" Missing permission: "+diagnostics.missingCommentPermissions.join(", ")+".";
    }else if(row.platform==="youtube"&&diagnostics.tokenAvailable===false){
      coverageSummary="YouTube OAuth token unavailable; reconnect Google or configure YOUTUBE_API_KEY.";
    }else if(row.platform==="reddit"&&rawNote.includes("Connect Reddit")){
      coverageSummary="Reddit OAuth credentials are not configured.";
    }else if(row.platform==="x"&&rawNote.includes("Connect X")){
      coverageSummary="X read access is not configured; the required search entitlement may be paid.";
    }else if(row.platform==="gdelt"){
      coverageSummary=rawNote.includes("429")?"GDELT rate-limited this request; a later scheduled run will retry.":rawNote.toLowerCase().includes("fetch failed")?"GDELT network request failed; no articles were collected on this run.":rawNote.slice(0,240);
    }else if(row.platform==="mastodon"&&Number(row.posts_seen||0)===0){
      coverageSummary="The public tag timeline was checked; no posts matched the Oyo relevance filter on this run.";
    }else if(row.platform==="news_rss"){
      coverageSummary="RSS/Atom feeds collected "+String(Number(row.posts_seen||0))+" records on this run.";
    }
    return [row.platform,{
      status:row.status,
      startedAt:row.started_at,
      postsSeen:Number(row.posts_seen||0),
      repliesSeen:Number(row.replies_seen||0),
      errorsCount:Number(row.errors_count||0),
      coverageSummary
    }];
  }));
  const oauthConnections = Object.fromEntries((oauthResult.rows || []).map(row => [row.provider, {
    accessTokenPresent: Boolean(row.access_token_present),
    refreshTokenPresent: Boolean(row.refresh_token_present),
    expiresAt: row.expires_at || null
  }]));
  return { collectionRuns, oauthConnections, blueskyLiveSearch: fastPublicSearchLast };
}

app.get("/v1/integrations/catalog", async (req, res, next) => {
  try {
    const runtime = await loadIntegrationRuntimeStatus();
    res.set("Cache-Control", "no-store");
    res.json({
      generatedAt: new Date().toISOString(),
      note: "Connection status uses persisted OAuth token metadata and the latest provider collection result. Configured does not imply unrestricted platform access.",
      integrations: getIntegrationCatalog(process.env, runtime)
    });
  } catch (error) { next(error); }
});

app.get("/v1/admin/integrations/status", adminRequired, async (req, res, next) => {
  try {
    const runtime = await loadIntegrationRuntimeStatus();
    res.set("Cache-Control", "no-store");
    res.json({
      generatedAt: new Date().toISOString(),
      integrations: getIntegrationCatalog(process.env, runtime)
    });
  } catch (error) { next(error); }
});

app.get("/health", async (req, res) => {
  if (!pool) return res.status(503).json({ status: "degraded", database: "not_configured" });
  try { await pool.query("SELECT 1"); res.json({ status: "ok", database: "connected" }); }
  catch { res.status(503).json({ status: "degraded", database: "unavailable" }); }
});

app.get("/v1/notifications/public-key", (req, res) => {
  if (!pushConfigured()) return res.status(503).json({ error:"push_not_configured" });
  res.set("Cache-Control", "no-store");
  res.json({ publicKey: process.env.VAPID_PUBLIC_KEY });
});
app.post("/v1/notifications/subscribe", dbRequired, async (req, res, next) => {
  try {
    if (!pushConfigured()) return res.status(503).json({ error:"push_not_configured" });
    const sub = req.body?.subscription;
    const endpoint = String(sub?.endpoint || "");
    const p256dh = String(sub?.keys?.p256dh || "");
    const auth = String(sub?.keys?.auth || "");
    if (!validUrl(endpoint) || !endpoint.startsWith("https://") || endpoint.length > 2048 ||
        !/^[A-Za-z0-9_-]{40,200}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,100}$/.test(auth)) return res.status(400).json({ error:"invalid_push_subscription" });
    await pool.query("INSERT INTO push_subscriptions (endpoint,p256dh,auth_secret) VALUES ($1,$2,$3) ON CONFLICT (endpoint) DO UPDATE SET p256dh=EXCLUDED.p256dh,auth_secret=EXCLUDED.auth_secret,last_seen_at=NOW()", [endpoint,p256dh,auth]);
    res.status(201).json({ subscribed:true });
  } catch (error) { next(error); }
});
app.post("/v1/notifications/unsubscribe", dbRequired, async (req, res, next) => {
  try {
    const endpoint = String(req.body?.endpoint || "");
    if (!validUrl(endpoint) || !endpoint.startsWith("https://") || endpoint.length > 2048) return res.status(400).json({ error:"invalid_endpoint" });
    await pool.query("DELETE FROM push_subscriptions WHERE endpoint=$1", [endpoint]);
    res.json({ unsubscribed:true });
  } catch (error) { next(error); }
});

app.get("/v1/public/updates", dbRequired, async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 100);
    const q = String(req.query.q || "").trim().slice(0, 120).replace(/[%_]/g, " ");
    const topic = String(req.query.topic || "").trim().slice(0, 80);
    const values = [];
    const where = ["status = 'published'"];
    if (q) {
      values.push("%" + q + "%");
      const n = values.length;
      where.push("(title ILIKE $" + n + " OR summary ILIKE $" + n + " OR topic ILIKE $" + n + " OR source_name ILIKE $" + n + ")");
    }
    if (topic) { values.push(topic); where.push("topic = $" + values.length); }
    values.push(limit);
    const result = await pool.query(
      "SELECT id, title, summary, topic, published_at AS \"publishedAt\", source_name AS \"sourceName\", source_url AS \"sourceUrl\", verification_status AS \"verificationStatus\" FROM public_updates WHERE " + where.join(" AND ") + " ORDER BY published_at DESC LIMIT $" + values.length,
      values
    );
    res.set("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
    res.json({ items: result.rows });
  } catch (error) { next(error); }
});

app.get("/v1/monitoring/summary", dbRequired, async (req, res, next) => {
  try {
    const { from, to } = req.query;
    if (!from || !to || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to)) || Date.parse(from) >= Date.parse(to)) {
      return res.status(400).json({ error: "valid_from_and_to_required" });
    }
    const result = await pool.query(
      "SELECT COALESCE(topic, 'Uncategorised') AS topic, COALESCE(source_name, 'Unknown') AS source, COUNT(*)::int AS count FROM public_updates WHERE status = 'published' AND published_at >= $1 AND published_at < $2 GROUP BY topic, source_name ORDER BY count DESC",
      [from, to]
    );
    res.json({ generatedAt: new Date().toISOString(), breakdown: result.rows });
  } catch (error) { next(error); }
});


const ANALYTICS_TYPES = new Set(["trend","sentiment","issue_map","swot","pestle","risk","evidence_review"]);
async function generateMonitoringReport(type, days) {
  const [postResult,threadResult] = await Promise.all([
    pool.query(
      "SELECT id, platform, post_url, post_text AS text, author_handle AS \"authorHandle\", published_at, ingested_at, verification_status FROM social_posts WHERE published_at >= NOW() - ($1::int * INTERVAL '1 day') AND verification_status <> 'excluded' ORDER BY published_at DESC NULLS LAST LIMIT 5000",
      [days]
    ),
    pool.query(
      "SELECT id, platform, root_post_id, post_url, content AS text, author_handle AS \"authorHandle\", published_at, ingested_at FROM social_threads WHERE published_at >= NOW() - ($1::int * INTERVAL '1 day') ORDER BY published_at DESC NULLS LAST LIMIT 10000",
      [days]
    )
  ]);
  const relevantPosts=postResult.rows.filter(post=>matchMonitoringScope(post.text,post.authorHandle).matched);
  const relevantPostIds=new Set(relevantPosts.map(post=>post.id));
  const relevantThreads=threadResult.rows.filter(thread=>relevantPostIds.has(thread.root_post_id)||matchMonitoringScope(thread.text,thread.authorHandle).matched);
  const aggregate = aggregatePosts([...relevantPosts,...relevantThreads]);
  return buildReport(type, aggregate, days);
}

app.get("/v1/monitoring/analytics", dbRequired, async (req, res, next) => {
  try {
    const type = String(req.query.type || "issue_map").toLowerCase();
    const days = Math.min(Math.max(Number.parseInt(req.query.days, 10) || 30, 1), 180);
    if (!ANALYTICS_TYPES.has(type)) return res.status(400).json({ error: "unsupported_report_type", supported: [...ANALYTICS_TYPES] });
    const report = await generateMonitoringReport(type, days);
    res.set("Cache-Control", "no-store");
    res.json({ ...report, generatedAt: new Date().toISOString() });
  } catch (error) { next(error); }
});

app.get("/v1/monitoring/performance", dbRequired, async (req,res,next) => {
  try {
    const allTime=String(req.query.period||"").toLowerCase()==="all";
    const days=allTime?null:Math.min(Math.max(Number.parseInt(req.query.days,10)||30,1),90);
    const postResult=await pool.query(
      "SELECT sp.id, sp.platform, sp.post_url AS url, sp.post_text AS text, sp.author_handle AS \"authorHandle\", sp.published_at AS \"publishedAt\", COUNT(st.id)::int AS \"commentCount\", COUNT(st.id) FILTER (WHERE position('?' in st.content)>0 OR position('？' in st.content)>0)::int AS \"questionCount\" FROM social_posts sp LEFT JOIN social_threads st ON st.root_post_id=sp.id AND ($1::int IS NULL OR st.published_at >= NOW()-($1::int*INTERVAL '1 day') OR st.published_at IS NULL) WHERE ($1::int IS NULL OR sp.published_at >= NOW()-($1::int*INTERVAL '1 day')) AND sp.verification_status <> 'excluded' GROUP BY sp.id,sp.platform,sp.post_url,sp.post_text,sp.author_handle,sp.published_at ORDER BY sp.published_at DESC NULLS LAST LIMIT 2500",
      [days]
    );
    const posts=postResult.rows
      .filter(post=>matchMonitoringScope(post.text,post.authorHandle).matched)
      .map(post=>({...post,commentCount:Number(post.commentCount)||0,questionCount:Number(post.questionCount)||0}));
    const eligibleIds=posts.map(post=>post.id);
    let hashtags=[],commentRows=[];
    if(eligibleIds.length){
      const [hashtagResult,commentResult]=await Promise.all([
        pool.query(
          "SELECT pk.normalized_keyword AS hashtag, COUNT(DISTINCT pk.source_post_id) FILTER (WHERE pk.source_post_id=ANY($2::uuid[]))::int AS \"postCount\", COUNT(DISTINCT pk.source_thread_id) FILTER (WHERE st.id IS NOT NULL)::int AS \"commentCount\", SUM(pk.occurrences)::int AS occurrences FROM post_keywords pk LEFT JOIN social_threads st ON st.id=pk.source_thread_id WHERE pk.term_type='hashtag' AND pk.normalized_keyword ~ '[[:alpha:]]' AND (pk.source_post_id=ANY($2::uuid[]) OR st.root_post_id=ANY($2::uuid[])) AND ($1::int IS NULL OR (pk.source_post_id IS NOT NULL AND EXISTS (SELECT 1 FROM social_posts p WHERE p.id=pk.source_post_id AND p.published_at>=NOW()-($1::int*INTERVAL '1 day'))) OR (st.id IS NOT NULL AND (st.published_at IS NULL OR st.published_at>=NOW()-($1::int*INTERVAL '1 day')))) GROUP BY pk.normalized_keyword ORDER BY \"postCount\" DESC,\"commentCount\" DESC LIMIT 100",
          [days,eligibleIds]
        ),
        pool.query(
          "SELECT st.id, st.root_post_id AS \"rootPostId\", st.platform, st.content AS text, st.published_at AS \"publishedAt\", st.author_handle AS \"authorHandle\" FROM social_threads st WHERE st.root_post_id=ANY($1::uuid[]) AND ($2::int IS NULL OR st.published_at >= NOW()-($2::int*INTERVAL '1 day') OR st.published_at IS NULL) ORDER BY st.published_at DESC NULLS LAST LIMIT 5000",
          [eligibleIds,days]
        )
      ]);
      hashtags=hashtagResult.rows;
      commentRows=commentResult.rows;
    }
    const commentThemes=aggregatePosts(commentRows).issueMap;
    const report=buildPerformanceReport({posts,hashtags,commentThemes,days,periodLabel:allTime?"All-time":"Last "+days+" days"});
    res.set("Cache-Control","no-store");
    res.json(report);
  }catch(error){next(error);}
});

app.post("/v1/admin/analytics/reports", dbRequired, adminRequired, async (req, res, next) => {
  try {
    const type = String(req.body?.type || "").toLowerCase();
    const days = Math.min(Math.max(Number.parseInt(req.body?.days, 10) || 30, 1), 180);
    if (!ANALYTICS_TYPES.has(type)) return res.status(400).json({ error: "unsupported_report_type", supported: [...ANALYTICS_TYPES] });
    const report = await generateMonitoringReport(type, days);
    const saved = await pool.query(
      "INSERT INTO analytics_reports (report_type, title, scope, period_start, period_end, methodology, findings, limitations) VALUES ($1,$2,$3::jsonb,NOW()-($4::int*INTERVAL '1 day'),NOW(),$5::jsonb,$6::jsonb,$7) RETURNING id, generated_at",
      [type, report.title, JSON.stringify(report.scope), days, JSON.stringify(report.methodology), JSON.stringify(report.findings), report.limitations.join(" ")]
    );
    res.status(201).json({ ...report, saved: saved.rows[0] });
  } catch (error) { next(error); }
});

app.get("/v1/admin/monitoring/collection-runs", dbRequired, adminRequired, async (req,res,next) => {
  try {
    const limit=Math.min(Math.max(Number.parseInt(req.query.limit,10)||30,1),100);
    const result=await pool.query("SELECT platform, collection_type, query_label, started_at, finished_at, status, posts_seen, replies_seen, errors_count, error_class, coverage_note FROM collection_runs ORDER BY started_at DESC LIMIT $1",[limit]);
    res.set("Cache-Control","no-store");
    res.json({runs:result.rows,generatedAt:new Date().toISOString()});
  } catch(error){next(error);}
});

app.get("/v1/monitoring/page-watchlist", (req,res) => {
  const ids=[...new Set(String(process.env.META_WATCH_PAGE_IDS||"").split(/[\s,;]+/).map(x=>x.trim()).filter(x=>/^\d{5,30}$/.test(x)))].slice(0,25);
  res.set("Cache-Control","no-store");
  res.json({
    configured:ids.length>0,
    count:ids.length,
    pageIds:ids,
    accessRequirement:"Pages you do not manage require Meta Page Public Content Access approval. A configured Page ID is not proof that Meta has granted access.",
    setup:"Set META_WATCH_PAGE_IDS in the backend environment as comma-separated public Facebook Page IDs, then redeploy."
  });
});

app.get("/v1/monitoring/coverage", dbRequired, async (req,res,next) => {
  try {
    const result=await pool.query(
      "SELECT DISTINCT ON (platform) platform, collection_type, started_at, finished_at, status, posts_seen, replies_seen, errors_count, coverage_note FROM collection_runs WHERE platform IN ('youtube','facebook','instagram','reddit','mastodon','news_rss','gdelt') ORDER BY platform, started_at DESC"
    );
    res.set("Cache-Control","no-store");
    res.json({
      providers:result.rows.map(row=>{
        let diagnostics=null;
        let coverageNote=String(row.coverage_note || "").slice(0,500);
        if(["facebook","instagram","youtube"].includes(row.platform)) {
          try {
            const parsed=JSON.parse(row.coverage_note || "{}");
            coverageNote=String(parsed.adapterNote || "").slice(0,500);
            const d=parsed.diagnostics || null;
            if(d) diagnostics={
              identityValidated:Boolean(d.identityValidated),
              grantedPermissions:d.grantedPermissions || [],
              missingPermissions:d.missingPermissions || [],
              commentPermissionReady:Boolean(d.commentPermissionReady),
              commentAccessStatus:d.commentAccessStatus || null,
              commentAccessNextStep:d.commentAccessNextStep || null,
              missingCommentPermissions:d.missingCommentPermissions || [],
              commentPostsChecked:d.commentPostsChecked ?? 0,
              commentsReturned:d.commentsReturned ?? 0,
              commentFetchErrors:d.commentFetchErrors ?? 0,
              lastCommentError:d.lastCommentError ? {errorClass:d.lastCommentError.errorClass,httpStatus:d.lastCommentError.httpStatus,providerCode:d.lastCommentError.providerCode,providerReason:d.lastCommentError.providerReason,providerDomain:d.lastCommentError.providerDomain,providerType:d.lastCommentError.providerType,providerSubcode:d.lastCommentError.providerSubcode,providerMessage:d.lastCommentError.providerMessage,recommendedAction:d.lastCommentError.recommendedAction,message:d.lastCommentError.message} : null,
              videosReturned:d.videosReturned ?? null,
              videosMatchingSubject:d.videosMatchingSubject ?? null,
              commentVideosChecked:d.commentVideosChecked ?? 0,
              youtubeAuthMode:d.youtubeAuthMode || null,
              youtubeApiKeyAvailable:Boolean(d.youtubeApiKeyAvailable),
              pagesFound:d.pagesFound ?? null,
              pagesChecked:d.pagesChecked ?? null,
              linkedInstagramAccounts:d.linkedInstagramAccounts ?? null,
              accountsChecked:d.accountsChecked ?? null,
              apiPostsReturned:d.apiPostsReturned ?? null,
              mediaReturned:d.mediaReturned ?? null,
              mediaMatchingOyo:d.mediaMatchingOyo ?? null,
              postsMatchingOyo:d.postsMatchingOyo ?? null,
              postsMatchedByPageIdentity:d.postsMatchedByPageIdentity ?? null,
              mediaMatchedByAccountIdentity:d.mediaMatchedByAccountIdentity ?? null,
              pagesWithErrors:d.pagesWithErrors ?? null,
              accountsWithErrors:d.accountsWithErrors ?? null,
              errorClass:d.errorClass || null,
              httpStatus:d.httpStatus || null,
              providerCode:d.providerCode || null,
              providerType:d.providerType || null,
              providerSubcode:d.providerSubcode || d.lastGraphError?.providerSubcode || null,
              graphErrorClass:d.lastGraphError?.errorClass || null,
              graphHttpStatus:d.lastGraphError?.httpStatus || null,
              graphProviderCode:d.lastGraphError?.providerCode || null,
              graphProviderType:d.lastGraphError?.providerType || null,
              graphProviderSubcode:d.lastGraphError?.providerSubcode || null,
              pageLimitReached:Boolean(d.pageLimitReached),
              publicPagesConfigured:d.publicPagesConfigured ?? 0,
              publicPagesChecked:d.publicPagesChecked ?? 0,
              publicPageErrors:d.publicPageErrors ?? 0,
              publicPageAccessStatus:d.publicPageAccessStatus || null,
              publicPageSystemUserToken:Boolean(d.publicPageSystemUserToken),
              insightsPagesConfigured:d.insightsPagesConfigured ?? 0,
              insightsPagesChecked:d.insightsPagesChecked ?? 0,
              insightsErrors:d.insightsErrors ?? 0,
              insightsPermissionReady:Boolean(d.insightsPermissionReady),
              pageInsights:Array.isArray(d.pageInsights)?d.pageInsights:[],
              accountLimitReached:Boolean(d.accountLimitReached)
            };
          } catch {}
        }
        return {
          platform:row.platform, collectionType:row.collection_type, lastStartedAt:row.started_at,
          lastFinishedAt:row.finished_at, status:row.status, postsSeen:row.posts_seen,
          repliesSeen:row.replies_seen, errors:row.errors_count, diagnostics, coverageNote
        };
      }),
      note:"Coverage reflects the latest recorded run for each configured adapter, not proof of exhaustive platform coverage.",
      generatedAt:new Date().toISOString()
    });
  } catch(error){next(error);}
});

app.get("/v1/monitoring/collected", dbRequired, async (req,res,next) => {
  try {
    const limit=Math.min(Math.max(Number.parseInt(req.query.limit,10)||100,1),250);
    const from=req.query.from ? new Date(String(req.query.from)) : new Date(Date.now()-90*24*60*60*1000);
    const to=req.query.to ? new Date(String(req.query.to)) : new Date();
    if(Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
      return res.status(400).json({error:"invalid_archive_date_range"});
    }
    const q=String(req.query.q||"").trim().slice(0,120).replace(/[%_]/g," ");
    const values=[from.toISOString(),to.toISOString()];
    let where="platform IN ('youtube','facebook','instagram','reddit','mastodon','news_rss','gdelt','bluesky') AND verification_status <> 'excluded' AND published_at >= $1 AND published_at < $2";
    if(q) {
      values.push("%"+q+"%");
      where+=" AND post_text ILIKE $"+values.length;
    }
    values.push(limit);
    const result=await pool.query(
      "SELECT platform, post_url AS \"sourceUrl\", author_handle AS \"authorHandle\", source_author_id AS \"sourceAuthorId\", post_text AS text, published_at AS \"publishedAt\", ingested_at AS \"ingestedAt\", collected_at AS \"collectedAt\", matched_phrase AS \"matchedPhrase\", match_reason AS \"matchReason\", match_confidence AS \"matchConfidence\", collection_method AS \"collectionMethod\" FROM social_posts WHERE "+where+" ORDER BY published_at DESC NULLS LAST, ingested_at DESC LIMIT $"+values.length,
      values
    );
    res.set("Cache-Control","no-store");
    res.json({
      items:result.rows,
      archiveWindowDays:90,
      from:from.toISOString(),
      to:to.toISOString(),
      generatedAt:new Date().toISOString(),
      note:"90-day public-source research leads. GDELT timestamps are provider seen/indexed dates; other providers supply their own publication timestamps. Records are not independently verified facts."
    });
  } catch(error){next(error);}
});

app.get("/v1/monitoring/keywords", dbRequired, async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 40, 1), 100);
    const [keywords, hashtags, coverage] = await Promise.all([
      pool.query("SELECT normalized_keyword AS keyword, term_type AS term_type, SUM(occurrences)::int AS occurrences, COUNT(DISTINCT COALESCE(source_post_id::text, source_thread_id::text))::int AS records FROM post_keywords GROUP BY normalized_keyword, term_type ORDER BY records DESC, occurrences DESC LIMIT $1", [limit]),
      pool.query("SELECT normalized_hashtag AS hashtag, SUM(occurrence_count)::int AS occurrences, COUNT(DISTINCT COALESCE(source_post_id::text, source_thread_id::text))::int AS records, MAX(last_seen_at) AS last_seen_at FROM discovered_hashtags GROUP BY normalized_hashtag ORDER BY records DESC, occurrences DESC LIMIT $1", [limit]),
      pool.query("SELECT platform, COUNT(DISTINCT COALESCE(source_post_id::text, source_thread_id::text))::int AS indexed_records FROM post_keywords GROUP BY platform ORDER BY indexed_records DESC")
    ]);
    res.set("Cache-Control", "no-store");
    res.json({ keywords: keywords.rows, hashtags: hashtags.rows, indexedPostsByPlatform: coverage.rows, methodology: "Frequency-based extraction of words, adjacent two-word phrases and hashtags from collected public posts. Not semantic understanding or sentiment analysis.", generatedAt: new Date().toISOString() });
  } catch (error) { next(error); }
});

app.get("/v1/monitoring/hashtag", dbRequired, async (req, res, next) => {
  try {
    const tag = String(req.query.tag || "Sarafadeen").trim().replace(/^#/, "").toLowerCase();
    if (tag !== "sarafadeen") return res.status(400).json({ error: "unsupported_hashtag" });
    const where = "(matched_phrase IS NOT NULL OR '#sarafadeen' = ANY(matched_hashtags) OR '#sarafadeenalli' = ANY(matched_hashtags) OR post_text ILIKE '%Sarafadeen Alli%' OR post_text ILIKE '%Sharafadeen Alli%') AND verification_status <> 'excluded'";
    const [totals, platforms, hourly, posts] = await Promise.all([
      pool.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE published_at >= NOW() - INTERVAL '24 hours')::int AS \"last24h\", COUNT(*) FILTER (WHERE published_at >= NOW() - INTERVAL '1 hour')::int AS \"lastHour\", MAX(ingested_at) AS \"latestAt\" FROM social_posts WHERE " + where),
      pool.query("SELECT platform, COUNT(*)::int AS count FROM social_posts WHERE " + where + " GROUP BY platform ORDER BY count DESC"),
      pool.query("SELECT date_trunc('hour', published_at) AS bucket, COUNT(*)::int AS count FROM social_posts WHERE " + where + " AND published_at >= NOW() - INTERVAL '24 hours' GROUP BY bucket ORDER BY bucket"),
      pool.query("SELECT platform, post_url AS \"postUrl\", author_handle AS \"authorHandle\", post_text AS \"postText\", published_at AS \"publishedAt\", matched_phrase AS \"matchedPhrase\", match_reason AS \"matchReason\", match_confidence AS \"matchConfidence\" FROM social_posts WHERE " + where + " ORDER BY published_at DESC LIMIT 30")
    ]);
    res.set("Cache-Control", "no-store");
    res.json({ tag: "#Sarafadeen", ...totals.rows[0], platforms: platforms.rows, hourly: hourly.rows, posts: posts.rows, generatedAt: new Date().toISOString() });
  } catch (error) { next(error); }
});

app.post("/v1/admin/social-posts", dbRequired, adminRequired, async (req, res, next) => {
  try {
    const { platform, externalId, postUrl, authorHandle = "", postText, publishedAt } = req.body || {};
    const exactTag = /(^|[^\p{L}\p{N}_])(?:#sarafadeen(?:alli)?|sarafadeen(?:\s+alli)?)(?![\p{L}\p{N}_])/iu;
    if (typeof platform !== "string" || !/^[a-z0-9_-]{2,40}$/i.test(platform) ||
        typeof externalId !== "string" || externalId.length < 1 || externalId.length > 240 ||
        typeof postUrl !== "string" || !validUrl(postUrl) ||
        typeof postText !== "string" || postText.length < 1 || postText.length > 12000 || !exactTag.test(postText) ||
        typeof publishedAt !== "string" || Number.isNaN(Date.parse(publishedAt))) {
      return res.status(400).json({ error: "post_must_contain_exact_sarafadeen_hashtag_and_valid_public_source_fields" });
    }
    const result = await pool.query(
      "INSERT INTO social_posts (platform, external_id, post_url, author_handle, post_text, published_at, matched_hashtags) VALUES ($1,$2,$3,$4,$5,$6,ARRAY['#sarafadeen']::TEXT[]) ON CONFLICT DO NOTHING RETURNING id",
      [platform.toLowerCase(), externalId, postUrl, String(authorHandle).slice(0,160), postText, publishedAt]
    );
    res.status(result.rowCount ? 201 : 200).json({ accepted: result.rowCount === 1, duplicate: result.rowCount === 0 });
  } catch (error) { next(error); }
});

app.get("/v1/operations/projects", dbRequired, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT id, name, description, status, updated_at AS \"updatedAt\" FROM projects WHERE visibility = 'public' ORDER BY updated_at DESC LIMIT 100");
    res.set("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
    res.json({ items: result.rows });
  } catch (error) { next(error); }
});

app.post("/v1/admin/updates", dbRequired, adminRequired, async (req, res, next) => {
  try {
    const { title, summary = "", topic = "General", publishedAt, sourceName, sourceUrl, verificationStatus = "unreviewed", status = "draft" } = req.body || {};
    const statuses = ["unreviewed", "reported", "corroborated", "verified", "corrected"];
    if (typeof title !== "string" || title.trim().length < 3 || title.length > 240 ||
        typeof publishedAt !== "string" || Number.isNaN(Date.parse(publishedAt)) ||
        typeof sourceUrl !== "string" || !validUrl(sourceUrl) || !statuses.includes(verificationStatus) ||
        !["draft", "published"].includes(status) || (status === "published" && !["corroborated", "verified"].includes(verificationStatus))) {
      return res.status(400).json({ error: "invalid_update_payload" });
    }
    const result = await pool.query(
      "INSERT INTO public_updates (title, summary, topic, published_at, source_name, source_url, verification_status, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (source_url) DO UPDATE SET title=EXCLUDED.title, summary=EXCLUDED.summary, topic=EXCLUDED.topic, published_at=EXCLUDED.published_at, source_name=EXCLUDED.source_name, verification_status=EXCLUDED.verification_status, status=EXCLUDED.status, updated_at=NOW() RETURNING id, title, verification_status AS \"verificationStatus\"",
      [title.trim(), String(summary).slice(0, 4000), String(topic).slice(0, 80), publishedAt, String(sourceName || "Unknown").slice(0, 160), sourceUrl, verificationStatus, status]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) { next(error); }
});



// --- Secure, server-side social account authorization (OAuth 2.0 + PKCE) ---
const crypto = require("node:crypto");
const OAUTH_REDIRECT_URI = process.env.OAUTH_REDIRECT_URI || "";
const OAUTH_FRONTEND_URL = process.env.OAUTH_FRONTEND_URL || "https://demtaiwo1-eng.github.io/sharafadeenalli.github.io/";
const META_LOGIN_CONFIG_ID = process.env.META_LOGIN_CONFIG_ID || "";
const META_ENV_CHECKS = Object.freeze({
  appIdPresent: Boolean(process.env.META_APP_ID && process.env.META_APP_ID.trim()),
  appSecretPresent: Boolean(process.env.META_APP_SECRET && process.env.META_APP_SECRET.trim()),
  loginConfigIdPresent: Boolean(META_LOGIN_CONFIG_ID.trim())
});
const TOKEN_KEY_TEXT = process.env.OAUTH_TOKEN_ENCRYPTION_KEY || "";
function tokenKey() {
  let key;
  if (/^[a-f0-9]{64}$/i.test(TOKEN_KEY_TEXT)) key = Buffer.from(TOKEN_KEY_TEXT, "hex");
  else { try { key = Buffer.from(TOKEN_KEY_TEXT, "base64"); } catch {} }
  return key && key.length === 32 ? key : null;
}
function encryptSecret(value) {
  const key = tokenKey();
  if (!key) throw new Error("oauth_encryption_key_not_configured");
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}
function decryptSecret(value) {
  const key = tokenKey();
  if (!key) throw new Error("oauth_encryption_key_not_configured");
  const [iv, tag, body] = String(value).split(".");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
}
const OAUTH_PROVIDERS = {
  x: { label:"X", developerUrl:"https://developer.x.com/en/portal/dashboard", client:"X_OAUTH_CLIENT_ID", secret:"X_OAUTH_CLIENT_SECRET", authorize:"https://twitter.com/i/oauth2/authorize", token:"https://api.x.com/2/oauth2/token", scopes:["tweet.read","users.read","offline.access"], auth:"basic", pkce:true },
  reddit: { label:"Reddit", developerUrl:"https://www.reddit.com/prefs/apps", client:"REDDIT_OAUTH_CLIENT_ID", secret:"REDDIT_OAUTH_CLIENT_SECRET", authorize:"https://www.reddit.com/api/v1/authorize", token:"https://www.reddit.com/api/v1/access_token", scopes:["identity","read"], auth:"basic", pkce:true, extra:{duration:"permanent"} },
  youtube: { label:"YouTube / Google", developerUrl:"https://console.cloud.google.com/apis/credentials", client:"GOOGLE_OAUTH_CLIENT_ID", secret:"GOOGLE_OAUTH_CLIENT_SECRET", authorize:"https://accounts.google.com/o/oauth2/v2/auth", token:"https://oauth2.googleapis.com/token", scopes:["https://www.googleapis.com/auth/youtube.readonly","https://www.googleapis.com/auth/youtube.force-ssl"], auth:"body", pkce:true, extra:{access_type:"offline",prompt:"consent select_account"} },
  facebook: { label:"Facebook", developerUrl:"https://developers.facebook.com/apps/", client:"META_APP_ID", secret:"META_APP_SECRET", authorize:"https://www.facebook.com/"+(process.env.META_GRAPH_API_VERSION||"v27.0")+"/dialog/oauth", token:"https://graph.facebook.com/"+(process.env.META_GRAPH_API_VERSION||"v27.0")+"/oauth/access_token", scopes:[], auth:"body", pkce:false, businessLogin:true },
  instagram: { label:"Instagram", developerUrl:"https://developers.facebook.com/apps/", client:"META_APP_ID", secret:"META_APP_SECRET", authorize:"https://www.facebook.com/v22.0/dialog/oauth", token:"https://graph.facebook.com/v22.0/oauth/access_token", scopes:[], auth:"body", pkce:false, businessLogin:true },
  threads: { label:"Threads", developerUrl:"https://developers.facebook.com/apps/", client:"THREADS_APP_ID", secret:"THREADS_APP_SECRET", authorize:"https://threads.net/oauth/authorize", token:"https://graph.threads.net/oauth/access_token", scopes:["threads_basic","threads_read_replies"], auth:"body", pkce:false },
  tiktok: { label:"TikTok", developerUrl:"https://developers.tiktok.com/", client:"TIKTOK_CLIENT_KEY", secret:"TIKTOK_CLIENT_SECRET", authorize:"https://www.tiktok.com/v2/auth/authorize/", token:"https://open.tiktokapis.com/v2/oauth/token/", scopes:["user.info.basic","video.list"], auth:"body", pkce:true },
  linkedin: { label:"LinkedIn", developerUrl:"https://www.linkedin.com/developers/apps", client:"LINKEDIN_CLIENT_ID", secret:"LINKEDIN_CLIENT_SECRET", authorize:"https://www.linkedin.com/oauth/v2/authorization", token:"https://www.linkedin.com/oauth/v2/accessToken", scopes:["openid","profile"], auth:"body", pkce:true },
  mastodon: { label:"Mastodon", developerUrl:"https://mastodon.social/settings/applications", client:"MASTODON_OAUTH_CLIENT_ID", secret:"MASTODON_OAUTH_CLIENT_SECRET", authorize:"https://mastodon.social/oauth/authorize", token:"https://mastodon.social/oauth/token", scopes:["read"], auth:"body", pkce:true }
};
function oauthRedirectUri() {
  if (!OAUTH_REDIRECT_URI || !OAUTH_REDIRECT_URI.startsWith("https://")) throw new Error("oauth_redirect_uri_https_required");
  return OAUTH_REDIRECT_URI;
}
function configuredOAuthProviders() {
  return Object.entries(OAUTH_PROVIDERS).map(([id,p]) => ({
    id, label:p.label, developerUrl:p.developerUrl, configured:Boolean(process.env[p.client] && (!p.secret || process.env[p.secret]) && (!p.businessLogin || META_LOGIN_CONFIG_ID)),
    connected:false, scopes:p.scopes,
    note: p.businessLogin ? "Uses the saved Facebook Login for Business configuration; requested permissions are controlled by Meta and access is subject to approval." :
      id==="x" ? "API read access may require a paid X developer entitlement; no paid plan will be activated." :
      id==="linkedin" ? "Basic identity scopes only; broader organisation/member content requires LinkedIn approval." :
      ["threads","tiktok"].includes(id) ? "Provider app review and permission approval may be required." :
      "Access is subject to the provider's free API quota, app approval and current terms."
  }));
}

// Public readiness exposes boolean configuration state only; no secret values or tokens.
app.get("/v1/auth/readiness", (req,res) => {
  res.set("Cache-Control","no-store");
  res.json({
    databaseConfigured:Boolean(pool),
    adminAuthConfigured:Boolean(adminToken),
    encryptionKeyConfigured:Boolean(tokenKey()),
    redirectUriConfigured:Boolean(OAUTH_REDIRECT_URI && OAUTH_REDIRECT_URI.startsWith("https://")),
    redirectUri:OAUTH_REDIRECT_URI && OAUTH_REDIRECT_URI.startsWith("https://") ? OAUTH_REDIRECT_URI : null,
    metaEnvironment:META_ENV_CHECKS,
    providers:configuredOAuthProviders().map(({id,label,developerUrl,configured})=>({id,label,developerUrl,configured}))
  });
});
app.get("/v1/auth/connections", dbRequired, adminRequired, async (req,res,next) => {
  try {
    const result=await pool.query("SELECT provider, scopes, expires_at, connected_at, updated_at FROM oauth_connections ORDER BY provider");
    const connected=new Map(result.rows.map(row=>[row.provider,row]));
    res.set("Cache-Control","no-store");
    res.json({ providers:configuredOAuthProviders().map(p=>({...p,connected:connected.has(p.id), ...(connected.has(p.id)?{expiresAt:connected.get(p.id).expires_at,connectedAt:connected.get(p.id).connected_at,grantedScopes:connected.get(p.id).scopes}:{})})), redirectUri:OAUTH_REDIRECT_URI || null });
  } catch(error){next(error);}
});
app.post("/v1/auth/connect/:provider", dbRequired, adminRequired, async (req,res,next) => {
  try {
    const provider=String(req.params.provider||"").toLowerCase(), p=OAUTH_PROVIDERS[provider];
    if(!p)return res.status(404).json({error:"unsupported_oauth_provider"});
    const required=[p.client,...(p.secret?[p.secret]:[]),...(p.businessLogin?["META_LOGIN_CONFIG_ID"]:[])];
    if(required.some(key=>!process.env[key])) return res.status(503).json({error:"provider_oauth_app_not_configured",required:required.filter(key=>!process.env[key])});
    if(!tokenKey())return res.status(503).json({error:"oauth_encryption_key_not_configured"});
    const redirectUri=oauthRedirectUri();
    const state=crypto.randomBytes(32).toString("base64url");
    const verifier=crypto.randomBytes(48).toString("base64url");
    const challenge=crypto.createHash("sha256").update(verifier).digest("base64url");
    await pool.query("DELETE FROM oauth_states WHERE expires_at < NOW()");
    await pool.query("INSERT INTO oauth_states(state_hash,provider,code_verifier_ciphertext,expires_at) VALUES($1,$2,$3,NOW()+INTERVAL '10 minutes')",[crypto.createHash("sha256").update(state).digest("hex"),provider,encryptSecret(verifier)]);
    const url=new URL(p.authorize);
    const params={response_type:"code",client_id:process.env[p.client],redirect_uri:redirectUri,state};
    if(p.businessLogin){params.config_id=META_LOGIN_CONFIG_ID;params.override_default_response_type="true";}
    else if(p.scopes.length)params.scope=p.scopes.join(" ");
    if(p.pkce){params.code_challenge=challenge;params.code_challenge_method="S256";}
    if(p.extra)Object.assign(params,p.extra);
    if(provider==="tiktok")params.client_key=process.env[p.client];
    for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
    res.set("Cache-Control","no-store");
    res.json({authorizationUrl:url.toString(),provider,expiresIn:600});
  } catch(error){next(error);}
});
app.get("/v1/auth/callback", dbRequired, async (req,res) => {
  const frontend=new URL(OAUTH_FRONTEND_URL);
  frontend.hash="integrations";
  try {
    const code=String(req.query.code||""), state=String(req.query.state||"");
    if(req.query.error)throw new Error("provider_authorization_declined");
    if(!code || !state || state.length>256)throw new Error("invalid_oauth_callback");
    const stateHash=crypto.createHash("sha256").update(state).digest("hex");
    const found=await pool.query("DELETE FROM oauth_states WHERE state_hash=$1 AND expires_at>NOW() RETURNING provider,code_verifier_ciphertext",[stateHash]);
    if(!found.rowCount)throw new Error("oauth_state_expired_or_invalid");
    const provider=found.rows[0].provider,p=OAUTH_PROVIDERS[provider];
    const redirectUri=oauthRedirectUri();
    const body=new URLSearchParams({grant_type:"authorization_code",code,redirect_uri:redirectUri});
    if(provider==="tiktok")body.set("client_key",process.env[p.client]);
    else body.set("client_id",process.env[p.client]);
    if(process.env[p.secret])body.set("client_secret",process.env[p.secret]);
    if(p.pkce)body.set("code_verifier",decryptSecret(found.rows[0].code_verifier_ciphertext));
    const headers={"Content-Type":"application/x-www-form-urlencoded",Accept:"application/json"};
    if(p.auth==="basic" && process.env[p.secret])headers.Authorization="Basic "+Buffer.from(process.env[p.client]+":"+process.env[p.secret]).toString("base64");
    const response=await fetch(p.token,{method:"POST",headers,body,signal:AbortSignal.timeout(15000)});
    const tokenEnvelope=await response.json().catch(()=>({}));
    const token=provider==="tiktok"?(tokenEnvelope.data||{}):tokenEnvelope;
    if(!response.ok || !token.access_token)throw new Error("provider_token_exchange_failed");
    let scopes=String(token.scope||token.scopes||"").split(/[ ,]+/).filter(Boolean);
    // Meta Login for Business often omits granted scopes from the token response.
    // Read the authoritative grant list from Graph API instead of persisting [].
    if(provider==="facebook" || provider==="instagram") {
      try {
        const permissionUrl=new URL("https://graph.facebook.com/"+(process.env.META_GRAPH_API_VERSION||"v27.0")+"/me/permissions");
        permissionUrl.searchParams.set("access_token",token.access_token);
        const permissionResponse=await fetch(permissionUrl,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(12000)});
        const permissionBody=await permissionResponse.json().catch(()=>({}));
        if(permissionResponse.ok && Array.isArray(permissionBody.data)) {
          scopes=permissionBody.data.filter(item=>item.status==="granted").map(item=>item.permission).filter(Boolean);
        }
      } catch(error) {
        console.warn(JSON.stringify({level:"warn",source:"meta_permission_introspection",provider,message:"Unable to refresh granted permission list"}));
      }
    }
    const expiresAt=token.expires_in?new Date(Date.now()+Number(token.expires_in)*1000).toISOString():null;
    await pool.query(
      "INSERT INTO oauth_connections(provider,access_token_ciphertext,refresh_token_ciphertext,token_type,scopes,expires_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(provider) DO UPDATE SET access_token_ciphertext=EXCLUDED.access_token_ciphertext,refresh_token_ciphertext=COALESCE(EXCLUDED.refresh_token_ciphertext,oauth_connections.refresh_token_ciphertext),token_type=EXCLUDED.token_type,scopes=EXCLUDED.scopes,expires_at=EXCLUDED.expires_at,updated_at=NOW()",
      [provider,encryptSecret(token.access_token),token.refresh_token?encryptSecret(token.refresh_token):null,String(token.token_type||"Bearer"),scopes,expiresAt]
    );
    frontend.searchParams.set("oauth","connected");frontend.searchParams.set("provider",provider);
  } catch(error) {
    frontend.searchParams.set("oauth","error");
    frontend.searchParams.set("reason",String(error.message||"authorization_failed").slice(0,100));
  }
  return res.redirect(303,frontend.toString());
});
app.delete("/v1/auth/connections/:provider", dbRequired, adminRequired, async(req,res,next)=>{
  try{
    const provider=String(req.params.provider||"").toLowerCase();
    if(!OAUTH_PROVIDERS[provider])return res.status(404).json({error:"unsupported_oauth_provider"});
    await pool.query("DELETE FROM oauth_connections WHERE provider=$1",[provider]);
    res.json({disconnected:true,provider});
  }catch(error){next(error);}
});


app.get("/v1/whatsapp/status",(req,res)=>{
  res.set("Cache-Control","no-store");
  res.json({configured:Boolean(process.env.WHATSAPP_ACCESS_TOKEN||process.env.META_SYSTEM_USER_TOKEN)&&Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID)&&Boolean(process.env.WHATSAPP_BUSINESS_ACCOUNT_ID),phoneNumberConfigured:Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID),businessAccountConfigured:Boolean(process.env.WHATSAPP_BUSINESS_ACCOUNT_ID),accessTokenConfigured:Boolean(process.env.WHATSAPP_ACCESS_TOKEN||process.env.META_SYSTEM_USER_TOKEN),webhookConfigured:Boolean(process.env.META_WEBHOOK_VERIFY_TOKEN&&process.env.META_APP_SECRET),graphVersion:process.env.META_GRAPH_API_VERSION||"v27.0",callbackUrl:META_WEBHOOK_CALLBACK_URL,accountModel:"single CampTech WhatsApp Business account"});
});
app.get("/v1/whatsapp/inbox",dbRequired,adminRequired,async(req,res,next)=>{
  try {
    const limit=Math.min(Math.max(Number.parseInt(req.query.limit,10)||50,1),100);
    const result=await pool.query("SELECT c.id AS conversation_id,c.wa_id,c.phone_number_id,c.status,c.last_message_at,co.profile_name,co.opted_in,m.direction,m.message_type,m.text_body,m.delivery_status,m.message_at FROM whatsapp_conversations c JOIN whatsapp_contacts co ON co.wa_id=c.wa_id LEFT JOIN LATERAL (SELECT direction,message_type,text_body,delivery_status,message_at FROM whatsapp_messages WHERE conversation_id=c.id ORDER BY message_at DESC LIMIT 1) m ON TRUE ORDER BY c.last_message_at DESC NULLS LAST LIMIT $1",[limit]);
    res.set("Cache-Control","no-store");res.json({items:result.rows,generatedAt:new Date().toISOString()});
  } catch(error){next(error);}
});
app.post("/v1/whatsapp/contacts/opt-in",dbRequired,adminRequired,async(req,res,next)=>{
  try {
    const waId=String(req.body?.waId||"").replace(/[^0-9]/g,"");
    const source=String(req.body?.source||"").trim().slice(0,240);
    if(!/^\d{8,15}$/.test(waId)||source.length<3)return res.status(400).json({error:"valid_wa_id_and_opt_in_source_required"});
    await pool.query("INSERT INTO whatsapp_contacts(wa_id,opted_in,opt_in_source,opted_in_at) VALUES($1,TRUE,$2,NOW()) ON CONFLICT(wa_id) DO UPDATE SET opted_in=TRUE,opt_in_source=EXCLUDED.opt_in_source,opted_in_at=NOW(),updated_at=NOW()",[waId,source]);
    res.status(201).json({optedIn:true,waId});
  } catch(error){next(error);}
});
app.post("/v1/whatsapp/messages",dbRequired,adminRequired,async(req,res,next)=>{
  try {
    const waId=String(req.body?.to||"").replace(/[^0-9]/g,"");
    const type=String(req.body?.type||"text");
    if(!/^\d{8,15}$/.test(waId)||!["text","template"].includes(type))return res.status(400).json({error:"valid_recipient_and_supported_message_type_required"});
    const contact=await pool.query("SELECT opted_in FROM whatsapp_contacts WHERE wa_id=$1",[waId]);
    if(!contact.rowCount||!contact.rows[0].opted_in)return res.status(403).json({error:"recipient_opt_in_required"});
    const phoneId=String(process.env.WHATSAPP_PHONE_NUMBER_ID||"");
    const token=String(process.env.WHATSAPP_ACCESS_TOKEN||process.env.META_SYSTEM_USER_TOKEN||"");
    if(!phoneId||!token)return res.status(503).json({error:"whatsapp_cloud_api_not_configured"});
    let message;
    if(type==="text") {
      const body=String(req.body?.text||"").trim().slice(0,4096);
      if(!body)return res.status(400).json({error:"message_text_required"});
      const window=await pool.query("SELECT MAX(message_at) AS last_inbound FROM whatsapp_messages m JOIN whatsapp_conversations c ON c.id=m.conversation_id WHERE c.wa_id=$1 AND m.direction='inbound'",[waId]);
      if(!window.rows[0]?.last_inbound||Date.now()-new Date(window.rows[0].last_inbound).getTime()>24*60*60*1000)return res.status(409).json({error:"customer_service_window_closed_use_approved_template"});
      message={messaging_product:"whatsapp",recipient_type:"individual",to:waId,type:"text",text:{preview_url:false,body}};
    } else {
      const name=String(req.body?.templateName||"").trim();
      const language=String(req.body?.language||"en").trim();
      if(!/^[a-z0-9_]{2,120}$/i.test(name))return res.status(400).json({error:"approved_template_name_required"});
      message={messaging_product:"whatsapp",to:waId,type:"template",template:{name,language:{code:language},components:Array.isArray(req.body?.components)?req.body.components:[]}};
    }
    const version=String(process.env.META_GRAPH_API_VERSION||"v27.0");
    const response=await fetch("https://graph.facebook.com/"+version+"/"+encodeURIComponent(phoneId)+"/messages",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(message),signal:AbortSignal.timeout(15000)});
    const payload=await response.json().catch(()=>({}));
    if(!response.ok||payload.error)return res.status(response.status||502).json({error:"whatsapp_send_failed",providerCode:payload.error?.code||null});
    const metaId=String(payload.messages?.[0]?.id||"");
    const conversation=await pool.query("INSERT INTO whatsapp_conversations(wa_id,phone_number_id,last_message_at) VALUES($1,$2,NOW()) ON CONFLICT(wa_id,phone_number_id) DO UPDATE SET last_message_at=NOW(),updated_at=NOW() RETURNING id",[waId,phoneId]);
    await pool.query("INSERT INTO whatsapp_messages(conversation_id,meta_message_id,direction,message_type,text_body,delivery_status,message_at,raw_payload) VALUES($1,$2,'outbound',$3,$4,'sent',NOW(),$5::jsonb) ON CONFLICT(meta_message_id) DO NOTHING",[conversation.rows[0].id,metaId||null,type,type==="text"?message.text.body:"Template: "+message.template.name,JSON.stringify(payload)]);
    res.status(201).json({sent:true,messageId:metaId});
  } catch(error){next(error);}
});
app.get("/v1/whatsapp/templates",dbRequired,adminRequired,async(req,res,next)=>{
  try {
    const waba=String(process.env.WHATSAPP_BUSINESS_ACCOUNT_ID||"");
    const token=String(process.env.WHATSAPP_ACCESS_TOKEN||process.env.META_SYSTEM_USER_TOKEN||"");
    if(!waba||!token)return res.status(503).json({error:"whatsapp_business_account_not_configured"});
    const version=String(process.env.META_GRAPH_API_VERSION||"v27.0");
    const url=new URL("https://graph.facebook.com/"+version+"/"+encodeURIComponent(waba)+"/message_templates");
    url.searchParams.set("fields","id,name,status,category,language");url.searchParams.set("limit","100");
    const response=await fetch(url,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},signal:AbortSignal.timeout(15000)});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)return res.status(502).json({error:"whatsapp_template_lookup_failed",providerCode:data.error?.code||null});
    res.set("Cache-Control","no-store");res.json({items:data.data||[]});
  } catch(error){next(error);}
});


app.get("/v1/monitoring/report", dbRequired, async (req,res,next) => {
  try {
    const days=Math.min(Math.max(Number.parseInt(req.query.days,10)||30,1),180);
    const [summary,platforms,topics,latestRuns,research]=await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS all_records,
        COUNT(*) FILTER (WHERE published_at>=NOW()-($1::int*INTERVAL '1 day'))::int AS period_records,
        COUNT(*) FILTER (WHERE published_at>=NOW()-INTERVAL '7 days')::int AS last_7_days,
        COUNT(*) FILTER (WHERE published_at>=NOW()-($1::int*INTERVAL '1 day') AND published_at IS NOT NULL)::int AS dated_records,
        COUNT(*) FILTER (WHERE published_at>=NOW()-($1::int*INTERVAL '1 day') AND post_url IS NOT NULL AND post_url<>'')::int AS linked_records,
        COUNT(*) FILTER (WHERE published_at>=NOW()-($1::int*INTERVAL '1 day') AND post_text ~* '(Oyo|Ibadan|Ogbomoso|Oke[- ]Ogun|Ibarapa|Oyo North|Oyo South|Oyo Central)')::int AS explicit_oyo_records,
        COUNT(DISTINCT platform)::int AS all_platforms
        FROM social_posts WHERE verification_status<>'excluded'`,[days]),
      pool.query(`SELECT platform,COUNT(*)::int AS records FROM social_posts
        WHERE verification_status<>'excluded' AND published_at>=NOW()-($1::int*INTERVAL '1 day')
        GROUP BY platform ORDER BY records DESC`,[days]),
      pool.query(`WITH recent AS (SELECT post_text FROM social_posts WHERE verification_status<>'excluded' AND published_at>=NOW()-($1::int*INTERVAL '1 day'))
        SELECT topic,COUNT(*)::int AS records FROM recent CROSS JOIN LATERAL (VALUES
        ('Governance',post_text ~* '(governance|government|senate|assembly|policy|budget|legislation)'),
        ('Infrastructure',post_text ~* '(road|bridge|transport|power|water|housing|drainage|infrastructure)'),
        ('Economy and jobs',post_text ~* '(job|employment|business|economy|inflation|market|salary|investment)'),
        ('Education',post_text ~* '(school|student|teacher|education|university|scholarship)'),
        ('Health',post_text ~* '(health|hospital|clinic|medical|medicine)'),
        ('Agriculture',post_text ~* '(farm|agriculture|farmer|food|crop)'),
        ('Security',post_text ~* '(security|police|crime|kidnap|safety|violence)')
        ) AS x(topic,matched) WHERE matched GROUP BY topic ORDER BY records DESC`,[days]),
      pool.query(`SELECT DISTINCT ON (platform) platform,status,started_at,finished_at,posts_seen,replies_seen,errors_count,coverage_note
        FROM collection_runs ORDER BY platform,started_at DESC`),
      pool.query(`SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE review_status='needs_review')::int AS needs_review,
        COUNT(*) FILTER (WHERE review_status='verified')::int AS verified,
        COUNT(*) FILTER (WHERE published_at IS NOT NULL)::int AS dated
        FROM research_documents`)
    ]);
    const total=platforms.rows.reduce((n,row)=>n+Number(row.records||0),0);
    const shares=platforms.rows.map(row=>Number(row.records||0)/Math.max(1,total));
    const hhi=shares.reduce((n,share)=>n+share*share,0);
    const entropy=shares.length>1?(-shares.reduce((n,share)=>n+(share?share*Math.log(share):0),0)/Math.log(shares.length)):0;
    const s=summary.rows[0]||{};
    const pct=(n,d)=>d?Math.round((Number(n)/Number(d))*1000)/10:0;
    const overview={
      allRecords:Number(s.all_records||0),periodRecords:Number(s.period_records||0),last7Days:Number(s.last_7_days||0),activePlatforms:platforms.rows.length,
      datedRecordsPct:pct(s.dated_records,s.period_records),sourceLinkPct:pct(s.linked_records,s.period_records),explicitOyoEvidencePct:pct(s.explicit_oyo_records,s.period_records),
      sourceConcentrationHHI:Math.round(hhi*1000)/1000,sourceDiversity:Math.round(entropy*1000)/1000
    };
    const recommendations=[];
    if(overview.activePlatforms<4) recommendations.push({priority:"high",title:"Improve source coverage",basis:"Fewer than four platforms have matching records in the selected period.",action:"Resolve provider permissions and credentials, then compare platform coverage before drawing broad conclusions."});
    if(overview.explicitOyoEvidencePct<60) recommendations.push({priority:"high",title:"Improve Oyo geographic evidence",basis:"Fewer than 60% of period records explicitly name Oyo locations or districts.",action:"Add verified LGA, ward and locality references to public source records and check geographic context during review."});
    if(overview.datedRecordsPct<95) recommendations.push({priority:"medium",title:"Repair publication dates",basis:"Some period records lack reliable publication timestamps.",action:"Preserve source publication dates and distinguish them from collection timestamps before trend interpretation."});
    if(topics.rows.length) recommendations.push({priority:"medium",title:"Publish issue-status evidence",basis:"The most frequently detected issue in this sample is "+topics.rows[0].topic+".",action:"For public accountability, publish dated, source-linked updates with location, responsible institution, current status, next milestone and a corrections channel."});
    recommendations.push({priority:"high",title:"Separate media activity from public opinion",basis:"Social and search records are not a representative sample of residents.",action:"Use independently sampled, transparent surveys for public-opinion estimates; do not infer approval or voter preference from online activity."});
    res.set("Cache-Control","no-store");
    res.json({
      generatedAt:new Date().toISOString(),periodDays:days,
      overview,recommendations,
      platforms:platforms.rows,topics:topics.rows,latestRuns:latestRuns.rows,
      research:{total:Number(research.rows[0]?.total||0),needsReview:Number(research.rows[0]?.needs_review||0),verified:Number(research.rows[0]?.verified||0),dated:Number(research.rows[0]?.dated||0)},
      interpretation:"Descriptive analysis of accessible, stored records only. Topic matches can overlap. Source coverage and automated collection do not measure public approval, voter preference, representativeness or election outcomes."
    });
  } catch(error){next(error);}
});

app.use("/v1/admin/monitoring/url-submissions", dbRequired, adminRequired, createMonitoringUrlRouter({ express, pool, getOAuthAccessToken, storeSocialPost }));

app.use((req, res) => res.status(404).json({ error: "not_found" }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.message === "Origin not allowed") return res.status(403).json({ error: "origin_not_allowed" });
  console.error(JSON.stringify({ level: "error", message: error.message, path: req.path }));
  res.status(500).json({ error: "internal_server_error" });
});
const server = app.listen(port, () => { console.log(JSON.stringify({ level: "info", message: "CampTech API listening", port })); setTimeout(syncPublicSources, 1000); setInterval(syncPublicSources, Math.max(60000, Number(process.env.COLLECTION_INTERVAL_MS || 900000))); setTimeout(runFastPublicSearch, 1500); setInterval(runFastPublicSearch, 10000); setTimeout(backfillUnindexedPostTerms, 3000); setInterval(backfillUnindexedPostTerms, 300000); });
async function shutdown() {
  server.close(async () => { if (pool) await pool.end(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
