const { generateSearchQueries, matchSubject, matchMonitoringScope, FIRST_NAME_VARIANTS, SURNAME_VARIANTS } = require("./subject-matcher");
const SEARCH_QUERIES = generateSearchQueries();
const PROVIDER_TERMS = [...new Set([...FIRST_NAME_VARIANTS, ...SURNAME_VARIANTS, '"senator alli"', '"senator ali"', "#sarafadeen", "#sarafadeenalli", "#sharafadeen", "#sharafadeenalli", "#oyo", '"#alli #oyo"'])];
const DEFAULT_QUERY = PROVIDER_TERMS.join("|");
const REDDIT_QUERY = PROVIDER_TERMS.join(" OR ");
const MASTODON_TAGS = ["sarafadeen", "sarafadeenalli", "sharafadeen", "sharafadeenalli", "oyo", "alli"];
let youtubeSearchCache = { expiresAt:0, value:null };
let youtubeBackoffUntil = 0;
let youtubeBackoffMs = 15 * 60 * 1000;
function noteYouTubeRateLimit() {
  youtubeBackoffUntil = Date.now() + youtubeBackoffMs;
  youtubeBackoffMs = Math.min(youtubeBackoffMs * 2, 6 * 60 * 60 * 1000);
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(options.timeoutMs || 12000) });
  const body = await response.text();
  if (!response.ok) {
    let providerCode = "";
    const error = new Error("provider_http_" + response.status);
    error.status = response.status;
    try {
      const payload = JSON.parse(body);
      const detail = payload.error || payload;
      providerCode = detail.code || detail.error_subcode || detail.type || detail.errors?.[0]?.reason || "";
      error.providerType = String(detail.type || "").replace(/[^a-z0-9_]/gi, "").slice(0, 60) || null;
      error.providerSubcode = Number.isFinite(Number(detail.error_subcode)) ? Number(detail.error_subcode) : null;
      error.providerReason = String(detail.errors?.[0]?.reason || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 80) || null;
      error.providerDomain = String(detail.errors?.[0]?.domain || "").replace(/[^a-z0-9_.-]/gi, "").slice(0, 80) || null;
      error.providerMessage = String(detail.message || detail.errors?.[0]?.message || "").replace(/[\r\n\t]+/g, " ").slice(0, 240) || null;
    } catch {}
    const safeCode = String(providerCode).replace(/[^a-z0-9_-]/gi, "").slice(0, 60);
    error.message = "provider_http_" + response.status + (safeCode ? "_" + safeCode : "");
    error.providerCode = safeCode || null;
    throw error;
  }
  try { return JSON.parse(body); }
  catch { throw new Error("provider_non_json_response"); }
}
function cleanHtml(value = "") {
  return String(value).replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&amp;/g,"&").replace(/&lt;/g,"<")
    .replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'")
    .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/\s+/g," ").trim();
}
function xmlValue(block, names) {
  for (const name of names) {
    const match = block.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
    if (match) return cleanHtml(match[1].replace(/^<!\[CDATA\[|\]\]>$/g,""));
  }
  return "";
}
function exactAnchor(text, context = "") { return matchMonitoringScope(text, context).matched; }

const OYO_LOCAL_RELEVANCE = /(^|[^\p{L}\p{N}_])#?oyo(?:\s+state)?(?![\p{L}\p{N}_])|\b(?:Ibadan|Ogbomosho|Ogbomoso|Iseyin|Saki|Ibarapa|Oke[-\s]Ogun|Akinyele|Egbeda|Oluyole|Lagelu|Afijio|Atiba|Atisbo|Irepo|Orelope|Ori\s+Ire|Ona\s+Ara|Oyo\s+(?:North|South|Central|East|West))\b/i;
function hasOyoGeographicEvidence(text) {
  const value=String(text||"");
  const explicitOyoPlace=/\b(?:Oyo(?:\s+State)?|Ogbomosho|Ogbomoso|Iseyin|Saki|Ibarapa|Oke[-\s]Ogun|Akinyele|Egbeda|Oluyole|Lagelu|Afijio|Atiba|Atisbo|Irepo|Orelope|Ori\s+Ire|Ona\s+Ara)\b/i.test(value);
  const roadNameOnly=/\bLagos[-\s]+Ibadan\s+Expressway\b/i.test(value)&&!explicitOyoPlace;
  return !roadNameOnly&&OYO_LOCAL_RELEVANCE.test(value);
}
function isOyoNewsItem(text, feedUrl) {
  const value=String(text || "");
  let host = "";
  try { host = new URL(feedUrl).hostname.toLowerCase(); } catch {}
  const officialOyoFeed = host === "oyostate.gov.ng" || host.endsWith(".oyostate.gov.ng");
  const explicitOyoPlace = /\b(?:Oyo(?:\s+State)?|Ogbomosho|Ogbomoso|Iseyin|Saki|Ibarapa|Oke[-\s]Ogun|Akinyele|Egbeda|Oluyole|Lagelu|Afijio|Atiba|Atisbo|Irepo|Orelope|Ori\s+Ire|Ona\s+Ara)\b/i.test(value);
  const roadNameOnly = /\bLagos[-\s]+Ibadan\s+Expressway\b/i.test(value) && !explicitOyoPlace;
  if (roadNameOnly && !exactAnchor(value)) return false;
  return exactAnchor(value) || officialOyoFeed || OYO_LOCAL_RELEVANCE.test(value);
}
function isOyoSocialItem(text) {
  const value=String(text || "");
  const localContext=hasOyoGeographicEvidence(value);
  const namedSubject=exactAnchor(value);
  const roadNameOnly=/\bLagos[-\s]+Ibadan\s+Expressway\b/i.test(value) &&
    !/\b(?:Oyo(?:\s+State)?|Ogbomosho|Ogbomoso|Iseyin|Saki|Ibarapa|Oke[-\s]Ogun|Akinyele|Egbeda|Oluyole|Lagelu|Afijio|Atiba|Atisbo|Irepo|Orelope|Ori\s+Ire|Ona\s+Ara)\b/i.test(value);
  // #Alli is a common surname: require Oyo location/context to avoid unrelated matches.
  // A Lagos-Ibadan Expressway mention alone is not sufficient Oyo context.
  return !roadNameOnly && (namedSubject || localContext);
}

async function reddit(oauthAccessToken) {
  const { REDDIT_CLIENT_ID:id, REDDIT_CLIENT_SECRET:secret, REDDIT_USER_AGENT:agent, REDDIT_REFRESH_TOKEN:refresh } = process.env;
  if (!oauthAccessToken && (!id || !secret || !agent || !refresh)) return { configured:false, posts:[], note:"Connect Reddit with OAuth or configure its client, user agent and refresh token." };
  let accessToken=oauthAccessToken;
  if(!accessToken){
    const basic = Buffer.from(id + ":" + secret).toString("base64");
    const tokenData = await fetchJson("https://www.reddit.com/api/v1/access_token", {
      method:"POST", headers:{ Authorization:"Basic " + basic, "Content-Type":"application/x-www-form-urlencoded", "User-Agent":agent },
      body:new URLSearchParams({ grant_type:"refresh_token", refresh_token:refresh }).toString()
    });
    accessToken=tokenData.access_token;
  }
  if (!accessToken) throw new Error("reddit_token_not_returned");
  const headers = { Authorization:"Bearer " + accessToken, "User-Agent":agent||"CampTechOyoMonitor/1.0" };
  const search = await fetchJson("https://oauth.reddit.com/search?q=" + encodeURIComponent(REDDIT_QUERY) + "&sort=new&limit=50&restrict_sr=false", { headers });
  const posts = [];
  for (const child of (search.data?.children || [])) {
    const p = child.data || {};
    const text = [p.title,p.selftext].filter(Boolean).join("\\n");
    if (!exactAnchor(text)) continue;
    const permalink = p.permalink ? "https://www.reddit.com" + p.permalink : "";
    const replies = [];
    if (p.num_comments > 0 && p.permalink) {
      try {
        const tree = await fetchJson("https://oauth.reddit.com" + p.permalink + ".json?limit=30&depth=4&sort=top", { headers });
        const walk = (nodes, depth=1) => {
          for (const node of nodes || []) {
            if (node.kind !== "t1" || !node.data) continue;
            const c=node.data;
            if (c.body && c.id) replies.push({ id:c.id, parentId:c.parent_id, depth, text:c.body, author:c.author, url:"https://www.reddit.com" + (c.permalink || p.permalink), publishedAt:c.created_utc ? new Date(c.created_utc*1000).toISOString() : null });
            if (depth < 4) walk(c.replies?.data?.children, depth+1);
          }
        };
        walk(tree?.[1]?.data?.children);
      } catch {}
    }
    posts.push({ id:p.id, text, url:permalink, author:p.author, authorId:p.author_fullname || null, publishedAt:p.created_utc ? new Date(p.created_utc*1000).toISOString() : null, replies });
  }
  return { configured:true, posts, note:"Reddit OAuth search; comment trees are limited to provider-returned comments and a four-level traversal." };
}

async function youtube(oauthAccessToken, credentials={}) {
  const key=process.env.YOUTUBE_API_KEY;
  if(!key && !oauthAccessToken) return {configured:false,posts:[],note:"Connect YouTube with Google OAuth or configure YOUTUBE_API_KEY.",diagnostics:{tokenAvailable:false}};
  // Search and commentThreads are public-data reads: prefer the API key over a broad OAuth token.
  const useApiKey=Boolean(key);
  const headers=useApiKey?{}:oauthAccessToken?{Authorization:"Bearer "+oauthAccessToken}:{};
  const keyParam=useApiKey?"&key="+encodeURIComponent(key):"";
  if(Date.now()<youtubeBackoffUntil) {
    const error=new Error("youtube_rate_limit_cooldown");
    error.status=429;
    throw error;
  }
  let search;
  if(youtubeSearchCache.expiresAt>Date.now() && youtubeSearchCache.value) {
    search=youtubeSearchCache.value;
  } else {
    try {
      search=await fetchJson("https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=50&q="+encodeURIComponent("Sarafadeen|Sharafadeen|#Sarafadeen|#SarafadeenAlli|#Oyo|#Alli")+keyParam,{headers});
      youtubeSearchCache={expiresAt:Date.now()+30*60*1000,value:search};
      youtubeBackoffMs=15*60*1000;
    } catch(error) {
      if(error.status===429) noteYouTubeRateLimit();
      throw error;
    }
  }
  const skipVideoIds=new Set((credentials.skipVideoIds||[]).map(String));
  const diagnostics={videosReturned:(search.items||[]).length,videosMatchingSubject:0,commentVideosChecked:0,commentsReturned:0,commentFetchErrors:0,commentVideoIdsAttempted:[],commentVideoIdsSkipped:0,youtubeAuthMode:useApiKey?"api_key":"oauth",youtubeApiKeyAvailable:useApiKey};
  const posts=[];
  for(const item of (search.items||[])){
    const id=item.id?.videoId,s=item.snippet||{};
    if(!id)continue;
    const text=[s.title,s.description].filter(Boolean).join("\\n");
    if(!exactAnchor(text))continue;
    diagnostics.videosMatchingSubject++;
    const replies=[];
    // Keep the post visible in the collection, but avoid re-reading comments
    // for videos already attempted in the recent collection window.
    const alreadyAttempted=skipVideoIds.has(String(id));
    if(alreadyAttempted) diagnostics.commentVideoIdsSkipped++;
    // Bound comment reads to ten matching videos per collection cycle.
    if(!alreadyAttempted && diagnostics.commentVideosChecked<10){
      diagnostics.commentVideosChecked++;
      try{
        const comments=await fetchJson("https://www.googleapis.com/youtube/v3/commentThreads?part=snippet,replies&videoId="+encodeURIComponent(id)+"&maxResults=30&textFormat=plainText"+keyParam,{headers});
        // Only successful reads enter the 24-hour skip ledger. Permission and
        // transient failures remain eligible for retry after credentials recover.
        diagnostics.commentVideoIdsAttempted.push(String(id));
        for(const thread of comments.items||[]){
          const top=thread.snippet?.topLevelComment?.snippet,cid=thread.snippet?.topLevelComment?.id;
          if(top&&cid)replies.push({id:cid,parentId:id,depth:1,text:top.textDisplay||"",author:"",url:"https://www.youtube.com/watch?v="+id+"&lc="+cid,publishedAt:top.publishedAt||null});
          for(const child of thread.replies?.comments||[])replies.push({id:child.id,parentId:cid,depth:2,text:child.snippet?.textDisplay||"",author:"",url:"https://www.youtube.com/watch?v="+id+"&lc="+child.id,publishedAt:child.snippet?.publishedAt||null});
        }
        diagnostics.commentsReturned+=replies.length;
      }catch(error){
        diagnostics.commentFetchErrors++;
        // Comments-disabled is a permanent per-video outcome; other failures
        // (especially insufficientPermissions) must not suppress retries.
        if(error.providerReason==="commentsDisabled") diagnostics.commentVideoIdsAttempted.push(String(id));
        if(error.status===429) noteYouTubeRateLimit();
        diagnostics.lastCommentError={
          httpStatus:Number(error.status)||null,
          providerCode:error.providerCode||null,
          providerReason:error.providerReason||null,
          providerDomain:error.providerDomain||null,
          providerMessage:error.providerMessage||null,
          recommendedAction:!useApiKey && error.providerReason==="insufficientPermissions" ? "Configure YOUTUBE_API_KEY for public video comments, or reauthorize with the YouTube force-SSL scope if OAuth access is required." : null,
          message:String(error.message||"youtube_comment_fetch_failed").slice(0,180)
        };
        if(error.status===429) break;
      }
    }
    posts.push({id,text,url:"https://www.youtube.com/watch?v="+id,author:s.channelTitle||"",authorId:s.channelId||null,publishedAt:s.publishedAt||null,replies});
  }
  return {configured:true,posts,diagnostics,note:"YouTube Data API search and commentThreads. Up to 30 comments are read for at most 10 matching videos per collection run. Commenter identities are not stored; API quota, disabled comments and provider access apply."};
}

function metaGraphUrl(path, params = {}) {
  const version=String(process.env.META_GRAPH_API_VERSION||"v27.0").replace(/[^v0-9.]/g,"");
  const url=new URL("https://graph.facebook.com/"+version+"/"+String(path));
  for(const [key,value] of Object.entries(params)) if(value!==undefined && value!==null) url.searchParams.set(key,String(value));
  return url.toString();
}
async function metaIdentity(userAccessToken) {
  return fetchJson(metaGraphUrl("me", { fields:"id,name", access_token:userAccessToken }));
}
async function metaPermissions(userAccessToken) {
  const result=await fetchJson(metaGraphUrl("me/permissions", { access_token:userAccessToken }));
  return (result.data || []).filter(item=>item.status==="granted").map(item=>item.permission).filter(Boolean);
}
async function metaPages(userAccessToken, includeInstagram = false) {
  const fields=includeInstagram ? "id,name,access_token,instagram_business_account,tasks" : "id,name,access_token,tasks";
  const pages=[];
  let url=metaGraphUrl("me/accounts",{fields,limit:100,access_token:userAccessToken});
  // Follow a bounded number of Graph API pages. Never return or persist paging URLs.
  for(let page=0;page<5 && url;page++) {
    const result=await fetchJson(url);
    if(Array.isArray(result.data)) pages.push(...result.data);
    url=result.paging?.next || null;
  }
  return pages;
}
async function fetchMetaEdge(url, maxItems=200, maxPages=2) {
  const data=[];
  let next=url, pagesRead=0;
  while(next && pagesRead<maxPages && data.length<maxItems) {
    const result=await fetchJson(next);
    const rows=Array.isArray(result.data)?result.data:[];
    data.push(...rows.slice(0,Math.max(0,maxItems-data.length)));
    next=result.paging?.next || null;
    pagesRead++;
  }
  return {data,pagesRead,hasMore:Boolean(next)};
}
const META_COMMENT_POST_LIMIT=Math.min(50,Math.max(1,Number(process.env.META_COMMENT_POSTS_PER_RUN)||20));
const META_COMMENTS_PER_POST=Math.min(100,Math.max(1,Number(process.env.META_COMMENTS_PER_POST)||100));
function metaErrorDiagnostic(error) {
  return {
    errorClass:error.status===429 ? "rate_limit" : "meta_graph_error",
    httpStatus:Number(error.status)||null,
    providerCode:error.providerCode||null,
    providerType:error.providerType||null,
    providerSubcode:error.providerSubcode||null,
    providerMessage:error.providerMessage||error.message||"Meta Graph API request failed"
  };
}
async function facebook(oauthAccessToken, credentials={}) {
  if(!oauthAccessToken) return {configured:false,posts:[],note:"No saved Facebook OAuth token is available.",diagnostics:{tokenAvailable:false}};
  const diagnostics={tokenAvailable:true,identityValidated:false,grantedPermissions:[],missingPermissions:[],pagesFound:0,pagesChecked:0,apiPostsReturned:0,postsMatchingOyo:0,postsMatchedByPageIdentity:0,pagesWithErrors:0,commentPermissionReady:false,commentPostsChecked:0,commentsReturned:0,commentFetchErrors:0,commentPostIdsAttempted:[],postsCollected:0,postsOutsideOyoContext:0};
  const skipIds=new Set((credentials.skipPostIds||[]).map(String));
  try {
    const [identity,permissions,pages]=await Promise.all([
      metaIdentity(oauthAccessToken),metaPermissions(oauthAccessToken),metaPages(oauthAccessToken,false)
    ]);
    diagnostics.identityValidated=Boolean(identity?.id);
    diagnostics.grantedPermissions=permissions;
    diagnostics.missingPermissions=["pages_show_list","pages_read_engagement"].filter(scope=>!permissions.includes(scope));
    const commentScopes=["pages_read_engagement","pages_read_user_content"];
    diagnostics.missingCommentPermissions=commentScopes.filter(scope=>!permissions.includes(scope));
    diagnostics.commentPermissionReady=diagnostics.missingCommentPermissions.length===0;
    diagnostics.commentAccessStatus=diagnostics.commentPermissionReady?"ready":"blocked_missing_meta_page_permission";
    diagnostics.commentAccessNextStep=diagnostics.commentPermissionReady?null:"In Meta Developers, add pages_read_user_content to the Facebook Login for Business configuration used by this app, request Advanced Access/App Review if required, then reconnect. Reconnecting without changing that configuration cannot grant the missing permission.";
    diagnostics.pagesFound=pages.length;
    const posts=[];
    for(const page of pages.slice(0,20)) {
      if(!page.id || !page.access_token) continue;
      diagnostics.pagesChecked++;
      try {
        const result=await fetchMetaEdge(metaGraphUrl(page.id+"/posts",{
          fields:"id,message,permalink_url,created_time,from",limit:100,access_token:page.access_token
        }),200,2);
        const pagePosts=result.data;
        diagnostics.apiPostsReturned+=pagePosts.length;
        for(const post of pagePosts) {
          const text=String(post.message || "");
          const scopeMatch=matchMonitoringScope(text);
          const identityMatch=matchSubject(page.name).matched;
          if(!scopeMatch.matched && !identityMatch) continue;
          const oyoContext=hasOyoGeographicEvidence(text);
          if(!post.permalink_url || !post.created_time) continue;
          diagnostics.postsCollected++;
          if(oyoContext) diagnostics.postsMatchingOyo++;
          else diagnostics.postsOutsideOyoContext++;
          if(identityMatch && !oyoContext) diagnostics.postsMatchedByPageIdentity++;
          const subjectMatch=scopeMatch.matched?scopeMatch:{matched:true,confidence:1,matchType:"managed_candidate_page_identity",scopeType:"candidate"};
          const item={id:post.id,text,url:post.permalink_url,author:page.name || post.from?.name || "",authorId:post.from?.id || null,publishedAt:post.created_time,replies:[],queryMatched:true,match:subjectMatch};
          if(diagnostics.commentPermissionReady && diagnostics.commentPostsChecked<META_COMMENT_POST_LIMIT && post.id && !skipIds.has(String(post.id))) {
            try {
              const comments=await fetchMetaEdge(metaGraphUrl(post.id+"/comments",{
                fields:"id,message,created_time,permalink_url",limit:META_COMMENTS_PER_POST,access_token:page.access_token
              }),META_COMMENTS_PER_POST,1);
              diagnostics.commentPostsChecked++;
              diagnostics.commentPostIdsAttempted.push(String(post.id));
              for(const comment of comments.data) {
                if(!comment.id || !comment.message) continue;
                item.replies.push({id:comment.id,parentId:post.id,depth:1,text:String(comment.message),author:"",url:comment.permalink_url || post.permalink_url,publishedAt:comment.created_time || null});
              }
              diagnostics.commentsReturned+=item.replies.length;
            } catch(error) {
              diagnostics.commentFetchErrors++;
              diagnostics.lastCommentError=metaErrorDiagnostic(error);
            }
          }
          posts.push(item);
        }
      } catch(error) {
        diagnostics.pagesWithErrors++;
        diagnostics.lastPageError=metaErrorDiagnostic(error);
        diagnostics.lastGraphError=diagnostics.lastPageError;
      }
    }
    // Optional public Page watchlist. Non-managed Page access works only after Meta grants
    // Page Public Content Access to this app; failed requests are reported, never bypassed.
    const publicPageIds=[...new Set(String(process.env.META_WATCH_PAGE_IDS||"").split(/[\s,;]+/).map(x=>x.trim()).filter(x=>/^\d{5,30}$/.test(x)))].slice(0,25);
    const publicPageToken=process.env.META_SYSTEM_USER_TOKEN||oauthAccessToken;
    diagnostics.publicPagesConfigured=publicPageIds.length;
    diagnostics.publicPageSystemUserToken=Boolean(process.env.META_SYSTEM_USER_TOKEN);
    diagnostics.publicPagesChecked=0;
    diagnostics.publicPageErrors=0;
    const managedIds=new Set(pages.map(page=>String(page.id)));
    for(const pageId of publicPageIds) {
      if(managedIds.has(pageId)) continue;
      try {
        const pageInfo=await fetchJson(metaGraphUrl(pageId,{fields:"id,name,link",access_token:publicPageToken}));
        const result=await fetchMetaEdge(metaGraphUrl(pageId+"/posts",{
          fields:"id,message,permalink_url,created_time",limit:50,access_token:publicPageToken
        }),100,1);
        diagnostics.publicPagesChecked++;
        diagnostics.apiPostsReturned+=result.data.length;
        for(const post of result.data) {
          const text=String(post.message||"");
          const scopeMatch=matchMonitoringScope(text);
          const identityMatch=matchSubject(pageInfo.name||"").matched;
          if((!scopeMatch.matched&&!identityMatch) || !post.permalink_url || !post.created_time) continue;
          const subjectMatch=scopeMatch.matched?scopeMatch:{matched:true,confidence:1,matchType:"managed_candidate_page_identity",scopeType:"candidate"};
          const item={id:post.id,text,url:post.permalink_url,author:pageInfo.name||"",publishedAt:post.created_time,replies:[],queryMatched:true,match:subjectMatch};
          if(diagnostics.commentPermissionReady && diagnostics.commentPostsChecked<META_COMMENT_POST_LIMIT && post.id && !skipIds.has(String(post.id))) {
            try {
              const comments=await fetchMetaEdge(metaGraphUrl(post.id+"/comments",{
                fields:"id,message,created_time,permalink_url",limit:META_COMMENTS_PER_POST,access_token:publicPageToken
              }),META_COMMENTS_PER_POST,1);
              diagnostics.commentPostsChecked++;
              diagnostics.commentPostIdsAttempted.push(String(post.id));
              for(const comment of comments.data) if(comment.id&&comment.message) item.replies.push({id:comment.id,parentId:post.id,depth:1,text:String(comment.message),author:"",url:comment.permalink_url||post.permalink_url,publishedAt:comment.created_time||null});
              diagnostics.commentsReturned+=item.replies.length;
            } catch(error) { diagnostics.commentFetchErrors++; diagnostics.lastCommentError=metaErrorDiagnostic(error); }
          }
          posts.push(item);
        }
      } catch(error) {
        diagnostics.publicPageErrors++;
        diagnostics.lastPublicPageError=metaErrorDiagnostic(error);
      }
    }
    diagnostics.publicPageAccessStatus=publicPageIds.length===0?"not_configured":diagnostics.publicPageErrors===0?"requests_succeeded":"requires_meta_ppca_or_page_access";
    // Page Insights are collected only for explicitly selected Pages that the connected user manages.
    // This avoids mixing performance metrics from unrelated managed Pages into the public subject watchlist.
    const insightsPageIds=[...new Set(String(process.env.META_INSIGHTS_PAGE_IDS||"").split(/[\s,;]+/).map(x=>x.trim()).filter(x=>/^\d{5,30}$/.test(x)))].slice(0,5);
    diagnostics.insightsPagesConfigured=insightsPageIds.length;
    diagnostics.insightsPagesChecked=0;
    diagnostics.insightsErrors=0;
    diagnostics.pageInsights=[];
    const insightsReady=permissions.includes("read_insights")&&permissions.includes("pages_read_engagement");
    diagnostics.insightsPermissionReady=insightsReady;
    for(const page of pages.filter(item=>insightsPageIds.includes(String(item.id)))) {
      const tasks=Array.isArray(page.tasks)?page.tasks:[];
      if(!insightsReady || !page.access_token || !tasks.includes("ANALYZE")) {
        diagnostics.insightsErrors++;
        diagnostics.lastInsightsStatus=!insightsReady?"missing_read_insights_or_pages_read_engagement":"missing_page_analyze_task_or_token";
        continue;
      }
      try {
        const [daily,unique]=await Promise.all([
          fetchMetaEdge(metaGraphUrl(page.id+"/insights",{metric:"page_media_view,page_post_engagements,page_follows",period:"day",date_preset:"last_28d",access_token:page.access_token}),100,1),
          fetchMetaEdge(metaGraphUrl(page.id+"/insights",{metric:"page_total_media_view_unique",period:"days_28",date_preset:"last_28d",access_token:page.access_token}),20,1)
        ]);
        const metricValues=new Map([...daily.data,...unique.data].map(metric=>[metric.name,metric]));
        const sumMetric=name=>(metricValues.get(name)?.values||[]).reduce((sum,value)=>sum+(Number(value.value)||0),0);
        const views=sumMetric("page_media_view");
        const engagements=sumMetric("page_post_engagements");
        const uniqueViews=sumMetric("page_total_media_view_unique");
        const follows=(metricValues.get("page_follows")?.values||[]).slice(-1)[0]?.value??null;
        diagnostics.pageInsights.push({
          pageId:String(page.id),pageName:String(page.name||"Managed Page"),
          period:"last_28d",mediaViews:views,postEngagements:engagements,
          uniqueMediaViews:uniqueViews,latestFollows:follows,
          engagementPerUniqueViewPct:uniqueViews>0?Number((engagements/uniqueViews*100).toFixed(2)):null
        });
        diagnostics.insightsPagesChecked++;
      } catch(error) {
        diagnostics.insightsErrors++;
        diagnostics.lastInsightsError=metaErrorDiagnostic(error);
      }
    }
    diagnostics.pageLimitReached=pages.length>20;
    return {configured:true,posts,diagnostics,note:"Facebook collection reads authorized managed Pages and an optional META_WATCH_PAGE_IDS public Page watchlist. Non-managed Page reads require Meta Page Public Content Access approval; failed requests are reported and never bypassed. Only posts matching the monitored subject are saved. Commenter identities are not stored."};
  } catch(error) {
    return {configured:true,posts:[],diagnostics:{...diagnostics,...metaErrorDiagnostic(error)},note:"Facebook diagnostics could not complete; see the safe Meta Graph error fields."};
  }
}
async function instagram(oauthAccessToken, credentials={}) {
  if(!oauthAccessToken) return {configured:false,posts:[],note:"No saved Facebook Login for Business OAuth token is available.",diagnostics:{tokenAvailable:false}};
  const diagnostics={tokenAvailable:true,identityValidated:false,grantedPermissions:[],missingPermissions:[],pagesFound:0,linkedInstagramAccounts:0,accountsChecked:0,mediaReturned:0,mediaMatchingOyo:0,mediaMatchedByAccountIdentity:0,accountsWithErrors:0,commentPermissionReady:false,commentPostsChecked:0,commentsReturned:0,commentFetchErrors:0,commentPostIdsAttempted:[],mediaCollected:0,mediaOutsideOyoContext:0};
  const skipIds=new Set((credentials.skipPostIds||[]).map(String));
  try {
    const [identity,permissions,pages]=await Promise.all([
      metaIdentity(oauthAccessToken),metaPermissions(oauthAccessToken),metaPages(oauthAccessToken,true)
    ]);
    diagnostics.identityValidated=Boolean(identity?.id);
    diagnostics.grantedPermissions=permissions;
    diagnostics.missingPermissions=["pages_show_list","instagram_basic"].filter(scope=>!permissions.includes(scope));
    diagnostics.missingCommentPermissions=["instagram_manage_comments"].filter(scope=>!permissions.includes(scope));
    diagnostics.commentPermissionReady=diagnostics.missingCommentPermissions.length===0;
    diagnostics.pagesFound=pages.length;
    const linked=pages.filter(page=>page.instagram_business_account?.id && page.access_token);
    diagnostics.linkedInstagramAccounts=linked.length;
    const posts=[];
    for(const page of linked.slice(0,20)) {
      const instagramId=page.instagram_business_account.id;
      diagnostics.accountsChecked++;
      try {
        const result=await fetchMetaEdge(metaGraphUrl(instagramId+"/media",{
          fields:"id,caption,media_type,permalink,timestamp,username",limit:100,access_token:page.access_token
        }),200,2);
        const mediaItems=result.data;
        diagnostics.mediaReturned+=mediaItems.length;
        for(const media of mediaItems) {
          const text=String(media.caption || "");
          const identityMatch=matchSubject(page.name).matched || matchSubject(media.username).matched;
          const scopeMatch=matchMonitoringScope(text);
          const oyoContext=OYO_LOCAL_RELEVANCE.test(text);
          if(!media.permalink || !media.timestamp) continue;
          diagnostics.mediaCollected++;
          if(oyoContext) diagnostics.mediaMatchingOyo++;
          else diagnostics.mediaOutsideOyoContext++;
          if(identityMatch && !oyoContext) diagnostics.mediaMatchedByAccountIdentity++;
          const author=media.username || page.name || "";
          if(!scopeMatch.matched && !identityMatch) continue;
          const subjectMatch=scopeMatch.matched?scopeMatch:{matched:true,confidence:1,matchType:"managed_candidate_account_identity",scopeType:"candidate"};
          const item={id:media.id,text,url:media.permalink,author,authorId:page.instagram_business_account.id,publishedAt:media.timestamp,replies:[],queryMatched:true,match:subjectMatch};
          if(diagnostics.commentPermissionReady && diagnostics.commentPostsChecked<META_COMMENT_POST_LIMIT && media.id && !skipIds.has(String(media.id))) {
            try {
              const comments=await fetchMetaEdge(metaGraphUrl(media.id+"/comments",{
                fields:"id,text,timestamp",limit:META_COMMENTS_PER_POST,access_token:page.access_token
              }),META_COMMENTS_PER_POST,1);
              diagnostics.commentPostsChecked++;
              diagnostics.commentPostIdsAttempted.push(String(media.id));
              for(const comment of comments.data) {
                if(!comment.id || !comment.text) continue;
                item.replies.push({id:comment.id,parentId:media.id,depth:1,text:String(comment.text),author:"",url:media.permalink,publishedAt:comment.timestamp || null});
              }
              diagnostics.commentsReturned+=item.replies.length;
            } catch(error) {
              diagnostics.commentFetchErrors++;
              diagnostics.lastCommentError=metaErrorDiagnostic(error);
            }
          }
          posts.push(item);
        }
      } catch(error) {
        diagnostics.accountsWithErrors++;
        diagnostics.lastAccountError=metaErrorDiagnostic(error);
        diagnostics.lastGraphError=diagnostics.lastAccountError;
      }
    }
    diagnostics.accountLimitReached=linked.length>20;
    return {configured:true,posts,diagnostics,note:"Instagram collection checks professional accounts linked to authorized Pages, reads up to 200 recent media items per account, and up to 100 comments on each of 25 media items per run. It includes media on the linked account; Oyo relevance is labelled separately in analytics. Completed media IDs rotate across collection runs for 24 hours. Commenter identities are not stored; private content is not collected."};
  } catch(error) {
    return {configured:true,posts:[],diagnostics:{...diagnostics,...metaErrorDiagnostic(error)},note:"Instagram diagnostics could not complete; see the safe Meta Graph error fields."};
  }
}


async function mastodon(oauthAccessToken) {
  const instance=String(process.env.MASTODON_INSTANCE_URL || "").replace(/\/$/,"");
  if (!instance) return { configured:false, posts:[], note:"MASTODON_INSTANCE_URL is not configured." };
  const token=oauthAccessToken||process.env.MASTODON_ACCESS_TOKEN;
  const headers=token ? { Authorization:"Bearer "+token } : {};
  const batches=await Promise.all(MASTODON_TAGS.map(async tag=>{
    try{return await fetchJson(instance+"/api/v1/timelines/tag/"+encodeURIComponent(tag)+"?limit=40",{headers});}
    catch{return [];}
  }));
  const unique=new Map();
  for(const data of batches) for(const post of data||[]) {
    const text=cleanHtml(post.content);
    if(post.id && exactAnchor(text)) unique.set(String(post.id),{id:post.id,text,url:post.url,author:post.account?.acct||"",authorId:post.account?.id||null,publishedAt:post.created_at,replies:[]});
  }
  return {configured:true,posts:[...unique.values()],note:"Public hashtag timelines for generated first-name and combined-name variants on the configured Mastodon instance. Results are deduplicated; coverage depends on that instance."};
}

async function rss() {
  const feeds=String(process.env.NEWS_RSS_FEEDS || "").split(",").map(x=>x.trim()).filter(Boolean).slice(0,20);
  if (!feeds.length) return { configured:false, posts:[], note:"NEWS_RSS_FEEDS is not configured. Add public Oyo State and Nigerian newsroom RSS feed URLs." };
  const posts=[];
  for (const feed of feeds) {
    try {
      const url=new URL(feed);
      if (!["http:","https:"].includes(url.protocol)) continue;
      const response=await fetch(url, { headers:{ Accept:"application/atom+xml, application/rss+xml, application/xml, text/xml" }, signal:AbortSignal.timeout(12000) });
      if (!response.ok) continue;
      const xml=await response.text();
      const blocks=[...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)];
      for (const match of blocks) {
        const block=match[2];
        const title=xmlValue(block,["title"]);
        const description=xmlValue(block,["description","summary","content"]);
        const text=[title,description].filter(Boolean).join("\n");
        if (!isOyoNewsItem(text, url.href)) continue;
        const linkMatch=block.match(/<link(?:\s+[^>]*)?href=["']([^"']+)["'][^>]*\/?\s*>|<link[^>]*>(https?:[^<]+)<\/link>/i);
        const link=linkMatch?.[1] || linkMatch?.[2] || xmlValue(block,["guid","id"]);
        const date=xmlValue(block,["pubDate","published","updated","dc:date"]);
        const publishedMs=date ? Date.parse(date) : NaN;
        if (!link || !Number.isFinite(publishedMs)) continue;
        const author=xmlValue(block,["author","dc:creator"]) || url.hostname;
        posts.push({
          id:link || title, text, url:link, author,
          publishedAt:new Date(publishedMs).toISOString(), replies:[], queryMatched:true
        });
      }
    } catch (error) {
      // A malformed or unavailable feed must not prevent the remaining feeds from being collected.
    }
  }
  return {
    configured:true, posts,
    note:"Public RSS/Atom collection: includes all items from the official Oyo State Government feed and Oyo-place/anchor matches from configured news feeds. Only titles, summaries, source links and publication dates are stored; coverage depends on the feeds."
  };
}

async function gdelt() {
  // Keep the free DOC query compact: long OR lists can produce non-JSON error pages.
  const queryTerms = [
    '"Sarafadeen Alli"', '"Sharafadeen Alli"', '"Sarafadeen"', '"Sharafadeen"',
    '"#sarafadeen"', '"#sarafadeenalli"', '"#sharafadeen"', '"#sharafadeenalli"',
    '"#oyo"', '"Oyo State"', '"Ibadan"', '"Ogbomoso"', '"Iseyin"', '"Saki"', '"Ibarapa"', '"Oke-Ogun"'
  ];
  const params = new URLSearchParams({
    query: queryTerms.join(" OR "),
    mode: "ArtList",
    format: "json",
    maxrecords: "75",
    timespan: "7d",
    sort: "DateDesc"
  });
  let response;
  for (let attempt = 0; attempt < 3; attempt++) {
    response = await fetch("https://api.gdeltproject.org/api/v2/doc/doc?" + params.toString(), {
      headers: { Accept: "application/json", "User-Agent": "OyoPublicDiscourseMonitor/1.0" },
      signal: AbortSignal.timeout(25000)
    });
    if (response.status !== 429 || attempt === 2) break;
    await new Promise(resolve => setTimeout(resolve, 6500 * (attempt + 1)));
  }
  if (!response.ok) {
    const error = new Error("gdelt_http_" + response.status);
    error.status = response.status;
    throw error;
  }
  const body = await response.text();
  let data;
  try { data = JSON.parse(body); }
  catch {
    const error = new Error("gdelt_non_json_response");
    error.status = response.status;
    throw error;
  }
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const posts = (data.articles || []).filter(item => item.url && item.title && item.seendate).map(item => {
    const match = String(item.seendate).match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
    const publishedAt = match ? new Date(Date.UTC(Number(match[1]), Number(match[2])-1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]))).toISOString() : null;
    return { id: item.url, text: String(item.title).slice(0,12000), url: item.url, author: item.domain || item.sourcecountry || "GDELT-indexed publisher", publishedAt, replies: [], queryMatched: true };
  }).filter(item => item.publishedAt && Date.parse(item.publishedAt) >= cutoff && exactAnchor(item.text));
  return { configured: true, posts, note: "Free, keyless GDELT DOC 2.0 search across candidate hashtags and Oyo place names. Rolling seven-day API window, capped at 75 article metadata records per run; the stored timestamp is GDELT's seen date, not independently confirmed publisher publication time. News coverage is not exhaustive." };
}

let blueskySearchTurn = 0;
let blueskySession = null;
async function getBlueskySession() {
  const handle=String(process.env.BLUESKY_HANDLE||"").trim();
  const password=String(process.env.BLUESKY_APP_PASSWORD||"").trim();
  if(!handle||!password)return null;
  const now=Date.now();
  if(blueskySession?.accessJwt&&blueskySession.expiresAt>now+5*60*1000)return blueskySession;
  const pds=blueskySession?.pds||"https://bsky.social";
  const refresh=blueskySession?.refreshJwt;
  const endpoint=refresh&&blueskySession?.expiresAt<=now+5*60*1000
    ?pds+"/xrpc/com.atproto.server.refreshSession"
    :"https://bsky.social/xrpc/com.atproto.server.createSession";
  const response=await fetch(endpoint,{
    method:refresh&&endpoint.includes("refreshSession")?"POST":"POST",
    headers:{"Content-Type":"application/json",Accept:"application/json",...(refresh&&endpoint.includes("refreshSession")?{Authorization:"Bearer "+refresh}:{})},
    body:JSON.stringify(refresh&&endpoint.includes("refreshSession")?{}:{identifier:handle,password}),
    signal:AbortSignal.timeout(10000)
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.accessJwt) {
    const error=new Error("bluesky_auth_failed_"+(data.error||response.status));
    error.status=response.status;
    throw error;
  }
  const pdsEndpoint=(data.didDoc?.service||[]).find(service=>service.type==="AtprotoPersonalDataServer")?.serviceEndpoint||pds;
  blueskySession={accessJwt:data.accessJwt,refreshJwt:data.refreshJwt||refresh,pds:pdsEndpoint,expiresAt:now+90*60*1000};
  return blueskySession;
}
async function bluesky() {
  const session=await getBlueskySession();
  if(!session)return {configured:false,posts:[],note:"Bluesky rapid search is dormant until BLUESKY_HANDLE and a dedicated BLUESKY_APP_PASSWORD are configured in the API service. Do not use the account's main password."};
  // Rotate all supported name variants one authenticated search request per scan.
  const query = FIRST_NAME_VARIANTS[blueskySearchTurn++ % FIRST_NAME_VARIANTS.length];
  const url = session.pds + "/xrpc/app.bsky.feed.searchPosts?q=" +
    encodeURIComponent(query) + "&sort=latest&limit=100";
  const data = await fetchJson(url, {
    headers: {
      Accept: "application/json",
      Authorization: "Bearer " + session.accessJwt,
      "atproto-proxy": "did:web:api.bsky.app#bsky_appview"
    },
    timeoutMs: 8000
  });
  const posts = [];
  for (const view of (data.posts || [])) {
    const record = view.record || {};
    const text = String(record.text || "");
    const author = String(view.author?.handle || "");
    const match = matchSubject(text, author + " " + String(view.author?.displayName || ""));
    if (!match.matched || match.matchType === "first_name_candidate") continue;
    const uri = String(view.uri || "");
    const rkey = uri.split("/").pop();
    if (!uri || !author || !rkey) continue;
    posts.push({
      id: uri,
      text,
      url: "https://bsky.app/profile/" + encodeURIComponent(author) + "/post/" + encodeURIComponent(rkey),
      author,
      authorId: view.author?.did || null,
      publishedAt: record.createdAt || view.indexedAt || null,
      replies: [],
      queryMatched: true
    });
  }
  return {
    configured: true,
    posts,
    note: "Authenticated public Bluesky search for monitored spelling variants; one latest-search request per fast scan. Results are limited to indexed posts returned by Bluesky."
  };
}

async function runAdapter(name, credentials={}) {
  const adapters={ bluesky, reddit:()=>reddit(credentials.accessToken), youtube:()=>youtube(credentials.accessToken,credentials), facebook:()=>facebook(credentials.accessToken,credentials), instagram:()=>instagram(credentials.accessToken), mastodon:()=>mastodon(credentials.accessToken), news_rss:rss, gdelt };
  if (!adapters[name]) throw new Error("unknown_adapter");
  return adapters[name]();
}
module.exports={ runAdapter };
