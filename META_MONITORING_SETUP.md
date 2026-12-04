# CampTech Oyo Meta monitoring setup

This guide describes the optional Meta capabilities added to the monitoring collector. A setting or callback being present does not mean Meta has approved the required access.

## 1. Public Facebook Page watchlist

1. Collect the numeric IDs of the public Facebook Pages that the monitoring team is authorised to watch.
2. In the Render service environment, set `META_WATCH_PAGE_IDS` to a comma-separated list of up to 25 IDs.
3. For Pages the connected Facebook user does not manage, request Meta's **Page Public Content Access (PPCA)** feature for the app. Ordinary Page permissions alone do not grant access to other Pages.
4. If your Meta Business account has an approved System User, set `META_SYSTEM_USER_TOKEN` privately in Render. The collector prefers this token for non-managed public Page requests; otherwise it uses the connected Facebook OAuth token.
5. Redeploy the API and reconnect Facebook if the user token has expired. Check the dashboard's Monitoring team tools for configured, checked and failed Page counts.

The collector saves only posts that match the configured subject matcher. It does not save every unrelated post from a watched Page. A Page ID in the environment is not proof of PPCA approval.

## 2. Meta webhook callback

The callback is:

`https://camptech-oyo-api.onrender.com/v1/webhooks/meta`

1. Set a long, random `META_WEBHOOK_VERIFY_TOKEN` in Render. Keep it private; do not commit it or paste it into chat.
2. Confirm `META_APP_SECRET` is set in Render.
3. In the Meta developer app, add the Webhooks product and configure the Page object with the `feed` field. Use the callback URL above and the same verification token.
4. Subscribe each eligible Page to the app's feed updates. The Page must have the app installed/subscribed and the authorising user must have the required Page task.
5. For Instagram, configure the Instagram object and the `comments` and `mentions` fields for the linked professional account. Complete the relevant permission review first.
6. The endpoint verifies Meta's SHA-256 request signature. Valid Page or Instagram notifications trigger a fresh permitted collector run. If another collection is already running, the webhook is acknowledged and that notification is not separately queued.

The webhook callback does not grant data access. Meta app review, Page subscription and account eligibility still apply.

## 3. Instagram comments

The collector checks for `instagram_manage_comments`. If Meta has not granted it, comment collection remains blocked and the dashboard reports the missing permission. Add the permission to the correct Meta Login for Business configuration, request the required access/review, and reconnect the Instagram professional account linked to an eligible Facebook Page.

## 4. Optional owned Page Insights

Page Insights are collected only for managed Pages that the monitoring team explicitly selects. This prevents unrelated Page performance from being mixed into the public subject-monitoring results.

1. Set `META_INSIGHTS_PAGE_IDS` to comma-separated IDs (up to five) of Pages you manage and on which the connected user has the `ANALYZE` task.
2. Confirm that `read_insights` and `pages_read_engagement` are granted in the Meta Login for Business configuration.
3. Reconnect Facebook and run a collection cycle.
4. Check Monitoring team tools for media views, unique media views, post engagements, follower count and engagement per unique view.

The collector uses the current Graph API version configured by `META_GRAPH_API_VERSION` (default `v27.0`) and current Page Insights metrics. Meta's current documentation states that Insights are only available for Pages with at least 100 likes, most metrics update about every 24 hours, and the Page access token must have the ANALYZE task plus `read_insights` and `pages_read_engagement`. <https://developers.facebook.com/docs/graph-api/reference/page/insights/>

## 5. Analytics available now

- Mention velocity: collected matching posts divided by the selected reporting-window days.
- Discussion growth: latest seven-day post count compared with the previous seven days.
- Comment density: collected comments divided by collected posts.
- Question share: comments containing question markers divided by collected comments.
- Comment coverage: posts with at least one stored comment divided by collected posts.
- Hashtag discussion comparison: comments per tagged post compared with the overall sample baseline.
- Source health: latest recorded success, partial, rate-limit or failure status by provider.
- Optional owned Page performance: Page media views, unique media views, post engagements, follower count and engagement per unique view when Meta returns those metrics.

These are descriptive measurements of accessible records, not a representative survey or a measure of public approval. Automated keyword and question detection requires human review, including for Yoruba, Pidgin, sarcasm and context.

## 6. Metrics that remain unavailable until separately integrated

- Median response time requires reliable identification of an authorised Page response; current comment records do not consistently identify that role.
- Ads Insights, Lead Ads, Messenger and WhatsApp Business are separate products and permissions. Lead and messaging records can contain personal data, so they are not enabled by this public-discussion monitoring change.
- Threads account OAuth is not the same as a public Threads keyword-search integration; no broad Threads search is claimed here.
- Meta's Content Library is a separately controlled research service. It is not treated as a standard Graph API feature in this app.

Do not automate Page likes or follows to obtain access. Those actions do not grant reading permission and are not part of the monitoring workflow.
