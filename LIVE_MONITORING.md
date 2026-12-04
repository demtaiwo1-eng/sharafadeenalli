# CampTech rapid public monitoring

## Rapid search loop

The API runs a lightweight Bluesky public search adapter every 10 seconds. It rotates through the configured first-name spelling variants (including **Sarafadeen**, **Sharafadeen** and close variants), reads the latest public search results, applies the subject matcher, de-duplicates posts in the existing `social_posts` table, indexes terms and notifies existing push subscribers.

- Status: `GET /v1/monitoring/live-search-status`
- Stored feed: `GET /v1/monitoring/collected`
- Browser feed refresh: every five seconds while the dashboard is visible.
- A 429 response activates exponential backoff, up to five minutes.

The public Bluesky AppView supports unauthenticated public `app.bsky.feed.searchPosts` reads. Search coverage depends on what Bluesky indexes and returns; it is not a guarantee of all posts across the network. See the [official Bluesky API reference](https://docs.bsky.app/docs/api/app-bsky-feed-get-feed).

## Other platforms

Facebook and Instagram collection continues through approved Graph API permissions, connected Pages/professional accounts and configured Page watchlists. Their webhook notifications can trigger immediate collection. WhatsApp Business Account webhooks store inbound messages and delivery statuses. The Meta Graph API does not provide unrestricted search of every public Facebook/Instagram post, personal profile or private group. YouTube, Reddit, RSS and GDELT continue on the normal provider schedule and are subject to their own quotas and access rules.

The five-second browser refresh is only a display refresh. It cannot accelerate a platform's indexing delay or override rate limits and permissions. Do not scrape private content or automate unsolicited contact.
