# Public web discovery collector

The scheduled GitHub Actions workflow uses Selenium + Chromium to search public web indexes for each seed phrase separately, run a bounded second pass for related phrases, and collect public pages returned by those indexes.

## Required GitHub Actions secrets

Set these in the backend repository's Actions secrets:

- `CAMPTECH_API_BASE_URL`: the CampTech API base URL, without a trailing slash.
- `CAMPTECH_ADMIN_API_TOKEN`: the existing admin API token. Never put this value in source code or chat.

## Database setup

Apply `migrations/006_public_research_archive.sql` once to the existing Neon database using the database owner. This migration only creates two new tables and indexes. It does not update or delete existing records. Do not enable the workflow until the migration is applied and the API is deployed.

## Running

Use Actions → CampTech public web discovery → Run workflow for a manual run. It also runs every six hours.

The collector searches Bing and DuckDuckGo using Chromium, extracts search snippets and accessible page text, checks the destination site's robots.txt, limits page visits, and submits batches to the authenticated API. New records are marked `needs_review`; they are not automatically published or mixed into verified news.

## Limits and responsible use

Search engines do not expose every indexed page. Search result markup, throttling and bot detection can change. The collector does not bypass authentication, paywalls, CAPTCHAs or access controls. It stops when the configured limits are reached. Review source quality, duplicate stories, publication dates, geography and claims before treating any result as verified.

The research archive is an evidence collection layer. The dashboard's public indicators are descriptive only; they are not a representative poll, a political actor/party score, a voter preference model, an election forecast or campaign optimisation tool.
