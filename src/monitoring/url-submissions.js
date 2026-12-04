"use strict";

const { Router } = require("express");
const { matchSubject } = require("./subject-matcher");

const TRUSTED_HOSTS = new Set([
  "youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be",
  "bsky.app", "reddit.com", "www.reddit.com", "old.reddit.com",
  "facebook.com", "www.facebook.com", "m.facebook.com",
  "instagram.com", "www.instagram.com"
]);

function canonicalizePublicUrl(raw) {
  let url;
  try { url = new URL(String(raw || "").trim()); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!TRUSTED_HOSTS.has(host)) return null;
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|igshid$|si$|feature$)/i.test(key)) url.searchParams.delete(key);
  }
  url.hostname = host;
  return { url, host, canonicalUrl: url.toString() };
}

function identifyPlatform(host) {
  if (host === "youtube.com" || host === "www.youtube.com" || host === "m.youtube.com" || host === "youtu.be") return "youtube";
  if (host === "bsky.app") return "bluesky";
  if (host === "reddit.com" || host === "www.reddit.com" || host === "old.reddit.com") return "reddit";
  if (host === "facebook.com" || host === "www.facebook.com" || host === "m.facebook.com") return "facebook";
  if (host === "instagram.com" || host === "www.instagram.com") return "instagram";
  return "unsupported";
}

function extractYouTubeId(url) {
  if (url.hostname === "youtu.be") return url.pathname.split("/").filter(Boolean)[0] || null;
  if (url.pathname === "/watch") return url.searchParams.get("v");
  const match = url.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})(?:\/|$)/);
  return match?.[1] || null;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(12000) });
  const body = await response.text();
  let payload = {};
  try { payload = body ? JSON.parse(body) : {}; } catch {}
  if (!response.ok) {
    const error = new Error("provider_http_" + response.status);
    error.status = response.status;
    error.providerCode = String(payload.error?.errors?.[0]?.reason || payload.error?.status || payload.error?.code || "").slice(0, 80);
    throw error;
  }
  return payload;
}

async function resolveSubmittedPost({ platform, url, getOAuthAccessToken }) {
  if (platform === "youtube") {
    const videoId = extractYouTubeId(url);
    if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return { status: "unsupported_url", note: "A supported YouTube video URL is required." };
    const key = String(process.env.YOUTUBE_API_KEY || "");
    if (!key) return { status: "permission_denied", errorCode: "youtube_api_key_missing", note: "Configure YOUTUBE_API_KEY to retrieve this public video through the YouTube Data API." };
    const data = await fetchJson("https://www.googleapis.com/youtube/v3/videos?part=snippet&id=" + encodeURIComponent(videoId) + "&key=" + encodeURIComponent(key));
    const item = data.items?.[0];
    if (!item) return { status: "collection_failed", errorCode: "youtube_video_not_returned", note: "The YouTube API did not return this video. It may be unavailable or inaccessible." };
    const s = item.snippet || {};
    return { platform, externalId: videoId, postUrl: "https://www.youtube.com/watch?v=" + videoId, text: [s.title, s.description].filter(Boolean).join("\n"), author: s.channelTitle || "", authorId: s.channelId || "", publishedAt: s.publishedAt || null };
  }

  if (platform === "bluesky") {
    const match = url.pathname.match(/^\/profile\/([^/]+)\/post\/([^/]+)\/?$/);
    if (!match) return { status: "unsupported_url", note: "Use a Bluesky post URL in /profile/handle/post/rkey format." };
    const handle = decodeURIComponent(match[1]);
    const rkey = decodeURIComponent(match[2]);
    const identity = await fetchJson("https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=" + encodeURIComponent(handle));
    if (!identity.did) return { status: "collection_failed", errorCode: "bluesky_handle_unresolved", note: "Bluesky did not resolve the submitted handle." };
    const uri = "at://" + identity.did + "/app.bsky.feed.post/" + rkey;
    const data = await fetchJson("https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=" + encodeURIComponent(uri) + "&depth=0&parentHeight=0");
    const post = data.thread?.post;
    if (!post?.record) return { status: "collection_failed", errorCode: "bluesky_post_unavailable", note: "Bluesky did not return the submitted post." };
    const author = post.author || {};
    return { platform, externalId: uri, postUrl: "https://bsky.app/profile/" + encodeURIComponent(author.handle || handle) + "/post/" + encodeURIComponent(rkey), text: String(post.record.text || ""), author: author.handle || handle, authorId: author.did || identity.did, publishedAt: post.record.createdAt || post.indexedAt || null };
  }

  if (platform === "reddit") {
    const match = url.pathname.match(/^\/(?:r\/[^/]+\/)?comments\/([a-z0-9]+)(?:\/|$)/i);
    if (!match) return { status: "unsupported_url", note: "Use a Reddit submission URL containing /comments/{post-id}/." };
    const token = await getOAuthAccessToken("reddit");
    if (!token) return { status: "permission_denied", errorCode: "reddit_oauth_not_connected", note: "Connect Reddit read access before submitting Reddit posts for collection." };
    const data = await fetchJson("https://oauth.reddit.com/comments/" + encodeURIComponent(match[1]) + ".json?raw_json=1&limit=1", { headers: { Authorization: "Bearer " + token, "User-Agent": process.env.REDDIT_USER_AGENT || "CampTechOyoMonitor/1.0" } });
    const post = data?.[0]?.data?.children?.[0]?.data;
    if (!post) return { status: "collection_failed", errorCode: "reddit_post_not_returned", note: "Reddit did not return this submission." };
    return { platform, externalId: String(post.id), postUrl: post.permalink ? "https://www.reddit.com" + post.permalink : url.toString(), text: [post.title, post.selftext].filter(Boolean).join("\n"), author: post.author || "", authorId: post.author_fullname || "", publishedAt: post.created_utc ? new Date(post.created_utc * 1000).toISOString() : null };
  }

  if (platform === "facebook") {
    const token = await getOAuthAccessToken("facebook");
    if (!token) return { status: "permission_denied", errorCode: "facebook_oauth_not_connected", note: "Connect an authorized Facebook account before retrieving this post." };
    const candidate = url.pathname.match(/(\d{5,30}_\d{5,30})/)?.[1] ||
      (url.searchParams.get("id") && url.searchParams.get("story_fbid") ? url.searchParams.get("id") + "_" + url.searchParams.get("story_fbid") : null);
    if (!candidate) return { status: "permission_denied", errorCode: "facebook_post_id_unavailable", note: "The submitted Facebook URL does not expose a Graph API post ID. Keep the URL as evidence; use a supported Page post URL or Meta-authorized URL format." };
    const version = process.env.META_GRAPH_API_VERSION || "v27.0";
    const data = await fetchJson("https://graph.facebook.com/" + version + "/" + encodeURIComponent(candidate) + "?fields=id,message,permalink_url,created_time,from&access_token=" + encodeURIComponent(token));
    return { platform, externalId: String(data.id || candidate), postUrl: data.permalink_url || url.toString(), text: String(data.message || ""), author: data.from?.name || "", authorId: data.from?.id || "", publishedAt: data.created_time || null };
  }

  if (platform === "instagram") {
    const token = await getOAuthAccessToken("instagram") || await getOAuthAccessToken("facebook");
    if (!token) return { status: "permission_denied", errorCode: "instagram_oauth_not_connected", note: "Connect an authorized Meta account with the required Instagram media access." };
    const version = process.env.META_GRAPH_API_VERSION || "v27.0";
    const embed = await fetchJson("https://graph.facebook.com/" + version + "/instagram_oembed?url=" + encodeURIComponent(url.toString()) + "&access_token=" + encodeURIComponent(token));
    if (!embed.media_id) return { status: "permission_denied", errorCode: "instagram_media_id_unavailable", note: "Meta did not expose a media ID for this Instagram URL." };
    const media = await fetchJson("https://graph.facebook.com/" + version + "/" + encodeURIComponent(embed.media_id) + "?fields=id,caption,permalink,timestamp,username&access_token=" + encodeURIComponent(token));
    return { platform, externalId: String(media.id), postUrl: media.permalink || url.toString(), text: String(media.caption || embed.title || ""), author: media.username || embed.author_name || "", authorId: "", publishedAt: media.timestamp || null };
  }

  return { status: "unsupported_url", errorCode: "platform_not_supported", note: "This source is not yet supported by the authorized URL resolver. The submitted URL is retained for follow-up." };
}

function createMonitoringUrlRouter({ express, pool, getOAuthAccessToken, storeSocialPost }) {
  const router = express.Router();

  router.get("/", async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
      const result = await pool.query(
        "SELECT id, submitted_url AS \"submittedUrl\", canonical_url AS \"canonicalUrl\", platform, status, external_id AS \"externalId\", post_text AS text, author_handle AS \"authorHandle\", published_at AS \"publishedAt\", matched_phrase AS \"matchedPhrase\", match_reason AS \"matchReason\", match_confidence AS \"matchConfidence\", error_code AS \"errorCode\", status_note AS note, submitted_at AS \"submittedAt\", processed_at AS \"processedAt\" FROM monitoring_url_submissions ORDER BY submitted_at DESC LIMIT $1",
        [limit]
      );
      res.set("Cache-Control", "no-store");
      res.json({ items: result.rows, generatedAt: new Date().toISOString() });
    } catch (error) { next(error); }
  });

  router.post("/", async (req, res, next) => {
    try {
      const normalized = canonicalizePublicUrl(req.body?.url);
      if (!normalized) return res.status(400).json({ error: "https_public_url_from_supported_platform_required" });
      const platform = identifyPlatform(normalized.host);
      const created = await pool.query(
        "INSERT INTO monitoring_url_submissions(submitted_url,canonical_url,platform,status) VALUES($1,$2,$3,'processing') ON CONFLICT(platform,canonical_url) DO NOTHING RETURNING id",
        [String(req.body.url).trim().slice(0, 2000), normalized.canonicalUrl, platform]
      );
      let submissionId;
      if (!created.rowCount) {
        const existing = await pool.query("SELECT id,status FROM monitoring_url_submissions WHERE platform=$1 AND canonical_url=$2", [platform, normalized.canonicalUrl]);
        const prior = existing.rows[0];
        if (!prior) return res.status(409).json({ error: "submission_conflict_retry" });
        if (["permission_denied", "collection_failed", "unsupported_url"].includes(prior.status)) {
          await pool.query("UPDATE monitoring_url_submissions SET status='processing',error_code=NULL,status_note='Retrying after a previous access or collection limitation.',processed_at=NULL,updated_at=NOW() WHERE id=$1", [prior.id]);
          submissionId = prior.id;
        } else {
          return res.status(200).json({ id: prior.id, status: "duplicate", existingStatus: prior.status, note: prior.status === "processing" ? "This URL is already being processed." : "This public URL has already been submitted." });
        }
      } else {
        submissionId = created.rows[0].id;
      }
      try {
        if (platform === "unsupported") {
          await pool.query("UPDATE monitoring_url_submissions SET status='unsupported_url',error_code='platform_not_supported',status_note='This platform is not currently supported by the URL resolver.',processed_at=NOW(),updated_at=NOW() WHERE id=$1", [submissionId]);
          return res.status(200).json({ id: submissionId, status: "unsupported_url", note: "This platform is not currently supported by the URL resolver." });
        }
        const resolved = await resolveSubmittedPost({ platform, url: normalized.url, getOAuthAccessToken });
        if (resolved.status) {
          await pool.query("UPDATE monitoring_url_submissions SET status=$2,error_code=$3,status_note=$4,processed_at=NOW(),updated_at=NOW() WHERE id=$1",
            [submissionId, resolved.status, resolved.errorCode || null, resolved.note || "",]);
          return res.status(200).json({ id: submissionId, status: resolved.status, note: resolved.note || "" });
        }
        if (!resolved.publishedAt || Number.isNaN(Date.parse(resolved.publishedAt)) || !resolved.postUrl || !resolved.externalId) {
          await pool.query("UPDATE monitoring_url_submissions SET status='collection_failed',error_code='required_source_fields_missing',status_note='The provider response did not include a usable public URL, external ID and publication timestamp.',processed_at=NOW(),updated_at=NOW() WHERE id=$1", [submissionId]);
          return res.status(200).json({ id: submissionId, status: "collection_failed", note: "The provider response did not include a usable public URL, external ID and publication timestamp." });
        }
        const match = matchSubject(resolved.text, resolved.author);
        const matchedPhrase = [match.firstNameVariant, match.surname].filter(Boolean).join(" ") || (match.firstNameVariant || "");
        if (!match.matched || match.confidence < 0.74 || match.matchType === "first_name_candidate") {
          await pool.query("UPDATE monitoring_url_submissions SET status='no_match',external_id=$2,post_text=$3,author_handle=$4,source_author_id=$5,published_at=$6,matched_phrase=$7,match_reason=$8,match_confidence=$9,status_note='The public post was retrieved, but it did not meet the subject-match confidence threshold.',processed_at=NOW(),updated_at=NOW() WHERE id=$1",
            [submissionId, resolved.externalId, String(resolved.text || "").slice(0, 12000), String(resolved.author || "").slice(0, 160), resolved.authorId || null, resolved.publishedAt, matchedPhrase || null, match.matchType, match.confidence || 0]);
          return res.status(200).json({ id: submissionId, status: "no_match", matchType: match.matchType, confidence: match.confidence || 0, note: "The post was retrieved but did not meet the matching threshold." });
        }
        const duplicate = await pool.query("SELECT id FROM social_posts WHERE platform=$1 AND (external_id=$2 OR post_url=$3) LIMIT 1", [platform, String(resolved.externalId), resolved.postUrl]);
        if (duplicate.rowCount) {
          await pool.query("UPDATE monitoring_url_submissions SET status='duplicate',external_id=$2,post_id=$3,post_text=$4,author_handle=$5,source_author_id=$6,published_at=$7,matched_phrase=$8,match_reason=$9,match_confidence=$10,status_note='The matching public post already exists in the monitoring archive.',processed_at=NOW(),updated_at=NOW() WHERE id=$1",
            [submissionId, String(resolved.externalId), duplicate.rows[0].id, String(resolved.text || "").slice(0, 12000), String(resolved.author || "").slice(0, 160), resolved.authorId || null, resolved.publishedAt, matchedPhrase || null, match.matchType, match.confidence]);
          return res.status(200).json({ id: submissionId, status: "duplicate", postId: duplicate.rows[0].id, note: "The matching post already exists in the archive." });
        }
        const postId = await storeSocialPost({
          platform, externalId: String(resolved.externalId).slice(0, 240), postUrl: resolved.postUrl,
          authorHandle: resolved.author || "", authorId: resolved.authorId || "", postText: resolved.text || "",
          publishedAt: resolved.publishedAt, collectionMethod: "public_url_submission", matchResult: match
        });
        await pool.query("UPDATE monitoring_url_submissions SET status='relevant_match',external_id=$2,post_id=$3,post_text=$4,author_handle=$5,source_author_id=$6,published_at=$7,matched_phrase=$8,match_reason=$9,match_confidence=$10,status_note='Retrieved from the platform API and stored as a relevant match.',processed_at=NOW(),updated_at=NOW() WHERE id=$1",
          [submissionId, String(resolved.externalId), postId, String(resolved.text || "").slice(0, 12000), String(resolved.author || "").slice(0, 160), resolved.authorId || null, resolved.publishedAt, matchedPhrase || null, match.matchType, match.confidence]);
        return res.status(201).json({ id: submissionId, status: "relevant_match", postId, matchType: match.matchType, confidence: match.confidence, note: "The platform returned the post, the subject matcher qualified it, and it was stored in the archive." });
      } catch (error) {
        const permissionDenied = [401, 403].includes(Number(error.status)) || ["10", "190", "200"].includes(String(error.providerCode || ""));
        const rateLimited = Number(error.status) === 429;
        const status = permissionDenied ? "permission_denied" : "collection_failed";
        const errorCode = rateLimited ? "provider_rate_limited" : error.providerCode || error.message || "provider_collection_failed";
        const note = permissionDenied ? "The platform denied access to this post. Check account permissions and post visibility." : rateLimited ? "The provider rate-limited this request. Retry later." : "The provider could not return this post. The submitted URL has been retained.";
        await pool.query("UPDATE monitoring_url_submissions SET status=$2,error_code=$3,status_note=$4,processed_at=NOW(),updated_at=NOW() WHERE id=$1",
          [submissionId, status, String(errorCode).slice(0, 100), note]);
        return res.status(200).json({ id: submissionId, status, errorCode, note });
      }
    } catch (error) { next(error); }
  });

  return router;
}

module.exports = { createMonitoringUrlRouter, canonicalizePublicUrl, identifyPlatform, extractYouTubeId, resolveSubmittedPost };
