const INTEGRATIONS = [
  { id: "x", name: "X", kind: "social", auth: "bearer", env: ["X_BEARER_TOKEN"], capabilities: ["keyword_search", "hashtag_search", "posts", "replies", "conversation_threads"], access: "Developer app and an access tier with the required search and conversation endpoints", docs: "https://docs.x.com/" },
  { id: "bluesky", name: "Bluesky", kind: "social", auth: "public_api", env: [], capabilities: ["keyword_search", "hashtag_search", "posts"], access: "Unauthenticated public search API at api.bsky.app; limited to public posts indexed and returned by Bluesky", docs: "https://docs.bsky.app/" },
  { id: "reddit", name: "Reddit", kind: "social", auth: "oauth", env: ["REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET", "REDDIT_USER_AGENT", "REDDIT_REFRESH_TOKEN"], capabilities: ["keyword_search", "subreddit_search", "posts", "comments", "nested_comment_trees"], access: "Registered OAuth application; commercial and research use must follow Reddit Data API terms", docs: "https://www.reddit.com/dev/api/" },
  { id: "youtube", name: "YouTube", kind: "social", auth: "api_key_or_oauth", env: ["YOUTUBE_API_KEY", "GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"], capabilities: ["video_search", "channels", "videos", "comments", "comment_replies"], access: "Set YOUTUBE_API_KEY or configure the Google OAuth client pair and connect an account. YouTube Data API quota and scopes apply", docs: "https://developers.google.com/youtube/v3" },
  { id: "facebook", name: "Facebook", kind: "social", auth: "oauth", env: ["META_APP_ID", "META_APP_SECRET"], capabilities: ["eligible_page_posts", "page_comments", "page_replies"], access: "Meta app, Page access and permissions; App Review/business verification may be required", docs: "https://developers.facebook.com/docs/graph-api/" },
  { id: "whatsapp", name: "WhatsApp Business", kind: "business_messaging", auth: "meta_system_user", env: ["META_APP_ID", "META_APP_SECRET", "META_WEBHOOK_VERIFY_TOKEN", "WHATSAPP_BUSINESS_ACCOUNT_ID", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_ACCESS_TOKEN"], capabilities: ["cloud_api_inbound_messages", "delivery_status_webhooks", "approved_templates", "opt_in_guarded_replies", "private_team_inbox"], access: "One CampTech WABA; Meta business verification, app review/Advanced Access and assigned System User assets are required for production use", docs: "https://developers.facebook.com/docs/whatsapp/cloud-api/" },
  { id: "instagram", name: "Instagram", kind: "social", auth: "oauth", env: ["META_APP_ID", "META_APP_SECRET"], capabilities: ["eligible_professional_media", "hashtags_where_supported", "comments", "comment_replies"], access: "Eligible professional account, Meta app and approved permissions; not unrestricted search of all personal accounts", docs: "https://developers.facebook.com/docs/instagram-platform/" },
  { id: "threads", name: "Threads", kind: "social", auth: "oauth", env: ["THREADS_APP_ID", "THREADS_APP_SECRET", "THREADS_ACCESS_TOKEN"], capabilities: ["supported_public_post_search", "posts", "replies"], access: "Meta developer app and supported Threads permissions/endpoints", docs: "https://developers.facebook.com/docs/threads/" },
  { id: "tiktok", name: "TikTok", kind: "social", auth: "oauth_or_research_approval", env: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET", "TIKTOK_ACCESS_TOKEN"], capabilities: ["authorised_video_search", "videos", "comments_where_permitted"], access: "Product-specific approval; Research API eligibility is restricted and is not general-purpose public firehose access", docs: "https://developers.tiktok.com/" },
  { id: "linkedin", name: "LinkedIn", kind: "social", auth: "oauth", env: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET", "LINKEDIN_ACCESS_TOKEN"], capabilities: ["authorised_member_content", "organisation_posts", "eligible_comments"], access: "Approved LinkedIn products and scopes; access to member/organisation content is permission-limited", docs: "https://learn.microsoft.com/linkedin/" },
  { id: "mastodon", name: "Mastodon", kind: "social", auth: "public_api", env: [], capabilities: ["public_tag_search", "public_posts", "statuses"], access: "Public hashtag timelines use mastodon.social by default; an optional MASTODON_INSTANCE_URL selects another instance. Coverage is limited to that instance", docs: "https://docs.joinmastodon.org/" },
  { id: "telegram", name: "Telegram", kind: "social", auth: "bot_or_client", env: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_API_ID", "TELEGRAM_API_HASH"], capabilities: ["authorised_channel_posts", "channel_discussions"], access: "Bot must be added with suitable permissions, or use an authorised Telegram client; private content is not in scope", docs: "https://core.telegram.org/" },
  { id: "discord", name: "Discord", kind: "community", auth: "bot", env: ["DISCORD_BOT_TOKEN", "DISCORD_APPLICATION_ID"], capabilities: ["authorised_server_messages", "threads", "replies"], access: "Bot installation and explicit server/channel permissions required", docs: "https://discord.com/developers/docs/intro" },
  { id: "news_rss", name: "News and RSS feeds", kind: "publisher", auth: "feed_urls", env: ["NEWS_RSS_FEEDS"], capabilities: ["articles", "headlines", "publisher_feeds"], access: "Public RSS/Atom feeds and publisher terms", docs: "https://www.rssboard.org/rss-specification" },
  { id: "gdelt", name: "GDELT public news search", kind: "publisher", auth: "public_api", env: [], capabilities: ["news_search", "article_metadata"], access: "Free public DOC 2.0 search; rate limits apply and indexed article metadata is not a complete news archive", docs: "https://www.gdeltproject.org/" },
  { id: "government_open_data", name: "Government and election open data", kind: "public_data", auth: "optional_api_key", env: ["GOVERNMENT_DATA_API_KEY", "INEC_API_BASE_URL"], capabilities: ["official_releases", "legislation", "election_data", "public_datasets"], access: "Use official public APIs, open datasets and published feeds; verify provenance and update cadence", docs: "https://data.gov.ng/" },
  { id: "twitch", name: "Twitch", kind: "video", auth: "oauth", env: ["TWITCH_CLIENT_ID", "TWITCH_CLIENT_SECRET", "TWITCH_ACCESS_TOKEN"], capabilities: ["channels", "streams", "videos", "clips", "chat_where_authorised"], access: "Helix API with registered app and OAuth; chat access and retention are separately governed", docs: "https://dev.twitch.tv/docs/api/" },
  { id: "tumblr", name: "Tumblr", kind: "social", auth: "oauth", env: ["TUMBLR_CONSUMER_KEY", "TUMBLR_CONSUMER_SECRET", "TUMBLR_OAUTH_TOKEN", "TUMBLR_OAUTH_SECRET"], capabilities: ["blogs", "posts", "tagged_posts_where_supported"], access: "Register an application and follow Tumblr API rate limits and content access rules", docs: "https://www.tumblr.com/docs/en/api/v2" },
  { id: "hacker_news", name: "Hacker News", kind: "community", auth: "public_api", env: [], capabilities: ["stories", "comments", "nested_item_trees"], access: "Public Firebase API; collection is limited to Hacker News content and its public item tree", docs: "https://github.com/HackerNews/API" },
];

function isConfigured(id, env) {
  const item = INTEGRATIONS.find(entry => entry.id === id);
  if (!item) return false;
  if (item.auth === "public_api") return COLLECTOR_STATUS[id] === "implemented";
  if (id === "whatsapp") return Boolean(env.META_APP_ID && env.META_APP_SECRET && env.META_WEBHOOK_VERIFY_TOKEN && env.WHATSAPP_BUSINESS_ACCOUNT_ID && env.WHATSAPP_PHONE_NUMBER_ID && (env.WHATSAPP_ACCESS_TOKEN || env.META_SYSTEM_USER_TOKEN));
  if (id === "youtube") return Boolean(env.YOUTUBE_API_KEY || (env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET));
  if (id === "telegram") return Boolean(env.TELEGRAM_BOT_TOKEN || (env.TELEGRAM_API_ID && env.TELEGRAM_API_HASH));
  if (id === "government_open_data") return Boolean(env.GOVERNMENT_DATA_API_KEY || env.INEC_API_BASE_URL);
  if (item.auth === "rss") return item.env.some(key => Boolean(env[key]));
  return item.env.length > 0 && item.env.every(key => Boolean(env[key]));
}

const COLLECTOR_STATUS = Object.freeze({
  bluesky: "implemented",
  reddit: "implemented",
  youtube: "implemented",
  facebook: "implemented",
  whatsapp: "separate_webhook_integration",
  instagram: "implemented",
  mastodon: "implemented",
  news_rss: "implemented",
  gdelt: "implemented",
  x: "not_wired_in_current_collector_dispatch",
  threads: "not_implemented",
  tiktok: "not_implemented",
  linkedin: "not_implemented",
  telegram: "not_implemented",
  discord: "not_implemented",
  government_open_data: "not_implemented",
  twitch: "not_implemented",
  tumblr: "not_implemented",
  hacker_news: "not_implemented"
});

function getIntegrationCatalog(env = process.env, runtime = {}) {
  const runs = runtime.collectionRuns || {};
  const oauthConnections = runtime.oauthConnections || {};
  return INTEGRATIONS.map(({ env: requiredEnv, ...item }) => {
    const oauthProvider = item.id;
    const oauth = oauthConnections[oauthProvider] || null;
    const run = runs[item.id] || null;
    const configuredFromEnv = isConfigured(item.id, env);
    const hasOauthToken = Boolean(oauth?.accessTokenPresent);
    const hasRefreshToken = Boolean(oauth?.refreshTokenPresent);
    const expiresAt = oauth?.expiresAt ? new Date(oauth.expiresAt).getTime() : null;
    const tokenExpired = Boolean(expiresAt && expiresAt <= Date.now());
    const collectorStatus = COLLECTOR_STATUS[item.id] || "not_verified";
    const configured = item.auth === "public_api" ? collectorStatus === "implemented" : configuredFromEnv || hasOauthToken;
    const configurationStatus = item.auth === "public_api"
      ? "no_credentials_required"
      : hasOauthToken ? "oauth_account_present"
      : configuredFromEnv ? "credentials_present" : "missing_credentials";
    let connectionStatus;
    if (item.auth === "public_api") {
      const publicRun = item.id === "bluesky" ? runtime.blueskyLiveSearch : run;
      if (publicRun?.status === "running") connectionStatus = "checking";
      else if (publicRun?.status === "succeeded") connectionStatus = "public_access_validated";
      else if (publicRun?.status === "partial") connectionStatus = "public_access_partial";
      else if (["failed", "rate_limited"].includes(publicRun?.status)) connectionStatus = "provider_unavailable";
      else connectionStatus = "public_access_not_tested";
    } else if (hasOauthToken) {
      if (tokenExpired && !hasRefreshToken) connectionStatus = "reauthorization_required";
      else if (run?.status === "running") connectionStatus = "checking";
      else if (run?.status === "partial") connectionStatus = "partial_access";
      else if (run?.status === "succeeded") connectionStatus = "connected";
      else if (["failed", "rate_limited"].includes(run?.status)) connectionStatus = "provider_unavailable";
      else connectionStatus = "oauth_token_present_not_tested";
    } else if (run?.status === "running") {
      connectionStatus = "checking";
    } else if (run?.status === "succeeded") {
      connectionStatus = "connected";
    } else if (configuredFromEnv) {
      connectionStatus = "credentials_present_not_validated";
    } else {
      connectionStatus = "not_configured";
    }
    const connected = ["connected", "partial_access", "public_access_validated", "public_access_partial"].includes(connectionStatus);
    const lastCollectionSource = item.id === "bluesky" && runtime.blueskyLiveSearch ? runtime.blueskyLiveSearch : run;
    const lastCollection = lastCollectionSource ? {
      status: lastCollectionSource.status,
      startedAt: lastCollectionSource.startedAt || lastCollectionSource.lastCheckedAt || null,
      postsSeen: Number(lastCollectionSource.postsSeen ?? lastCollectionSource.postsReturned ?? 0),
      repliesSeen: Number(lastCollectionSource.repliesSeen || 0),
      errorsCount: Number(lastCollectionSource.errorsCount || (lastCollectionSource.error ? 1 : 0)),
      coverageSummary: String(lastCollectionSource.coverageSummary || lastCollectionSource.note || "")
    } : null;
    return {
      ...item,
      configured,
      requiredEnvironment: requiredEnv,
      configurationStatus,
      connectionStatus,
      collectorStatus,
      connected,
      lastCollection,
      statusMeaning: "Connection state is based on persisted OAuth tokens and the latest recorded collector run. A connected source does not imply exhaustive platform coverage or access to private content."
    };
  });
}
module.exports = { getIntegrationCatalog };
