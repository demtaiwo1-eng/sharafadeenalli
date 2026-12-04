# CampTech Oyo — Auditable Public Presence KPI

## Purpose and interpretation

The Public Presence KPI measures the availability, accuracy, discoverability and serviceability of public information. It is not a measure of political support, persuasion, voter sentiment, popularity or campaign effectiveness. The 75% threshold is an operational target, not a guarantee or a marketing claim.

## Scoring formula

There are 19 fixed criteria worth exactly 100 points. For each criterion:

`earned points = criterion points × min(verified numerator ÷ denominator, 1)`

The total score is the sum of earned criterion points. Numerators and denominators are integer counts from a documented audit or source export. The ratio is capped at 100%; over-performance on one criterion cannot compensate by creating extra points. Only a current `auto_pass` earns the criterion's full points. `auto_fail`, `unverified`, pending legacy records and expired records earn zero. A failed automated check is not silently treated as missing data.

A component is marked:
- **Not measured** — no current verified evidence exists for any criterion in the component.
- **Partially measured** — at least one, but not all, criteria have current verified evidence.
- **Measured** — all criteria have current verified evidence.

The overall score is labelled provisional until all criteria have current verified evidence. The score and evidence-coverage percentage must always be displayed together.

## Components and weights

| Component | Weight |
|---|---:|
| Official information accuracy and completeness | 15 |
| Search discoverability | 20 |
| Publishing consistency and accessibility | 20 |
| Verified public activity | 20 |
| Official platform coverage | 15 |
| Public enquiry responsiveness | 10 |
| **Total** | **100** |

Each component is split into fixed, documented criteria in `migrations/008_auditable_presence_kpi.sql`. Criterion weights and freshness windows are stored in `presence_kpi_criteria`.

## Evidence rules

Every submission must include:
- Criterion key.
- Integer numerator and denominator.
- Public HTTP(S) evidence URL.
- Audit notes of at least 20 characters describing the test, sample and limitations.
- Observation timestamp and future validity deadline.
- Evidence type and submitter label.

New evidence is evaluated by deterministic rules. The result is `auto_pass`, `auto_fail` or `unverified`; there is no human review/approval step in the KPI scoring workflow. Each run stores its rule version, individual check results, source, timestamp and outcome in `presence_kpi_evidence` and the append-only `presence_kpi_audit`. Only the latest `auto_pass`, unexpired evidence per criterion is used. Evidence expires at its recorded `valid_until`; refresh it after the next audit. Never substitute a configured connection for a successful sync, or a reported project milestone for verified completion.

## Operating cadence

- Website availability, platform sync health and indexability: weekly or on each scheduled technical check.
- Search indexing, link integrity, publishing and accessibility: at least every 14–30 days.
- Official profile accuracy and channel inventory: at least every 30–90 days.
- Project and public activity records: verify each new milestone and refresh stale records.
- Enquiry responsiveness: review monthly using aggregate counts; do not store unnecessary sensitive message content in KPI evidence.

## API

All routes are protected by the existing `ADMIN_API_TOKEN` middleware:
- `GET /v1/admin/presence/score`
- `GET /v1/admin/presence/criteria`
- `GET /v1/admin/presence/evidence`
- `POST /v1/admin/presence/evidence`
- `POST /v1/admin/presence/from-editorial` — generates pending evidence for `verified_public_updates`, `source_attribution` or `public_activity_evidence` from the complete rolling 30-day editorial sample. The API calculates the numerator and denominator from the latest editorial decision per post; the operator cannot supply the counts. It records a representative public source URL and up to 20 sample source links in the audit note. It never verifies the KPI evidence automatically.
- `POST /v1/admin/presence/run` — scheduled/manual automatic evaluation of criteria with implemented rule packs.
- `GET /v1/admin/presence/audit/:id`

Migration 008 is additive and idempotent. The startup migration script applies only this new migration inside a transaction after confirming the initial CampTech schema exists. It does not reset, truncate or replace existing application tables.

## Editorial-to-KPI evidence bridge

The editorial bridge is an evidence-generation aid, not an advertising-performance shortcut. It considers all collected, non-excluded posts published in the rolling 30-day period and uses only each post's latest human editorial decision. The selected criterion determines the numerator rule; the denominator remains the full eligible sample. If there is no recent sample or no public source URL, no evidence record is created. A successful evaluation immediately records `auto_pass` or `auto_fail` against the 75% rule; only `auto_pass` contributes points. Editorial review labels are not used by this KPI bridge. The current bridge covers three criteria from the public-post sample; the other criteria remain `unverified` until their own objective rule packs are implemented. Ad spend, impressions, reach and interactions do not establish service delivery and are not used by this bridge. Ad spend, impressions, reach and interactions do not establish service delivery and are not used by this bridge.
\n## Automatic evaluation governance\n\nMigration 009 adds explicit automatic outcomes, rule version, evaluated timestamp and JSON check results. The KPI score counts only `auto_pass` evidence and awards full criterion points; it does not award fractional points based on a numerator ratio. The 75% threshold is applied by the current editorial bridge. It evaluates source URL and content/subject/geography completeness, not the truth of the underlying claim, completion of a public project, or public opinion. Criteria without a deterministic and sufficiently reliable source are `unverified` and score zero until a suitable rule pack and authoritative data source exist.\n