# CampTech public post URL submission

The administrator-only URL intake is mounted at:

- `POST /v1/admin/monitoring/url-submissions`
- `GET /v1/admin/monitoring/url-submissions?limit=50`

Both routes require the existing `Authorization: Bearer ADMIN_API_TOKEN` header. The POST body is JSON: `{"url":"https://..." }`.

## Supported resolvers

| Platform | Resolver | Required access |
| --- | --- | --- |
| YouTube | YouTube Data API `videos.list` | `YOUTUBE_API_KEY` |
| Bluesky | Public AT Protocol identity and post-thread endpoints | Public indexed post |
| Reddit | Reddit OAuth comments endpoint | Connected Reddit read OAuth |
| Facebook | Meta Graph API post lookup | Connected Meta token and access to the post |
| Instagram | Meta Instagram oEmbed followed by media lookup | Connected Meta token and the required media/oEmbed permissions |

Only HTTPS URLs on the explicit provider host allowlist are accepted. The service never fetches an arbitrary URL supplied by a user. It calls fixed provider API hosts, does not follow redirects, and does not bypass privacy or access controls.

## Result states

- `relevant_match`: the provider returned the post, it passed the subject confidence threshold and it was saved.
- `no_match`: the provider returned the post, but it did not meet the subject match threshold.
- `duplicate`: the URL or matching platform post already exists.
- `permission_denied`: credentials, permission or source visibility prevented retrieval.
- `unsupported_url`: the URL format/platform is not supported.
- `collection_failed`: the provider did not return usable source data or an unexpected error occurred.
- `processing`: a request is currently being resolved.

A submitted URL is not counted as a collected post merely because the administrator submitted it. The original URL and outcome are retained in `monitoring_url_submissions`.

## Provenance fields

Newly collected social posts retain source author ID when the provider exposes one, matched phrase, matching rule, confidence, collection method and collection timestamp. Historical rows are preserved; legacy provenance columns remain null/default until new collection cycles refresh those rows.

## Database activation

Migration `010_monitoring_url_submissions.sql` is additive. It adds provenance columns and indexes to `social_posts`, and creates `monitoring_url_submissions`. It does not delete, truncate or rewrite existing records.

The Render service starts with `npm run migrate && npm start`. Therefore merging and deploying this backend change will apply migration 010 automatically. Obtain explicit production database approval before merging this PR.

## Known limits

- Facebook Graph API does not provide unrestricted search of every public post or personal profile.
- Instagram retrieval depends on Meta's current oEmbed/media access and approved permissions.
- Reddit OAuth access and platform rate limits apply.
- YouTube API key quota and video availability apply.
- Bluesky public search/index availability is not exhaustive.
- Threads, X, TikTok, LinkedIn, arbitrary Mastodon instances and generic news URLs are not resolved by this URL intake yet. Their URLs must not be represented as collected records.
- Comment collection continues through each platform's existing scheduled adapter and permissions; URL submission does not imply that every comment is available.
