# CampTech Oyo — Auditable Public Presence KPI

## Purpose and interpretation

The Public Presence KPI measures the availability, discoverability, consistency and serviceability of public information. It is not a measure of political support, persuasion, voter sentiment, popularity or campaign effectiveness. The 75% threshold is an operational target, not a guarantee or a marketing claim.

Automated checks are deliberately narrow. A matching URL or text pattern proves only that the stored record has the required structure; it does not prove that a statement is true, a project is complete, a service was delivered or residents approve.

## Scoring formula

There are 19 fixed criteria worth exactly 100 points. For each criterion:

`earned points = criterion points` when the latest evidence is a current `auto_pass`; otherwise `earned points = 0`.

A PASS is only possible when the criterion's published deterministic rule succeeds. FAIL, NOT VERIFIED, legacy pending/verified/rejected records and expired evidence earn zero. Legacy human-verified records are preserved but are not counted under the new automatic-only scoring policy.

The overall score is labelled provisional until all criteria have current automatic evidence. The score and evidence-coverage percentage must always be displayed together. A 75% target is reached only when the score is at least 75/100; this is not a measure of public opinion.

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

The 19 criterion definitions, weights and freshness windows are stored in `presence_kpi_criteria` and created by migration 008.

## Automatic outcomes

- **PASS (`auto_pass`)** — every deterministic check for the criterion passes its threshold; full criterion points are awarded while evidence remains current.
- **FAIL (`auto_fail`)** — a usable sample exists but the criterion falls below its threshold; zero points.
- **NOT VERIFIED (`unverified`)** — no reliable sample or authoritative source exists, the provider is unavailable, or the criterion has no safe deterministic rule; zero points.
- **Expired** — evidence past `valid_until` earns zero and must be refreshed.

There is no human reviewer, approval queue or manual verification action in the KPI scoring workflow. Each run stores the evaluator name, rule version, individual checks, sample numerator/denominator, evidence URL, evaluation timestamp, outcome and append-only audit event.

## Current automatic rule coverage

Only three of the 19 criteria currently have a connected deterministic rule pack. They evaluate the rolling 30-day set of collected, non-excluded public posts. The first two use all eligible collected posts as their denominator; the public-activity rule uses only records matching the subject-name patterns as its denominator, so unrelated Oyo-only posts cannot dilute the subject-specific result:

1. `verified_public_updates`: PASS when at least 75% of sampled records have a public HTTP(S) source URL.
2. `source_attribution`: PASS when at least 75% have a public URL and at least 40 characters of text.
3. `public_activity_evidence`: PASS when at least 75% of subject-matched records have a public URL and Oyo geographic context in the text.

These are structural completeness checks only. The labels inherited from the original 19-criterion framework must not be interpreted as fact-checking or proof of delivery. The remaining 16 criteria stay NOT VERIFIED until reliable data sources and deterministic rules are implemented. They do not receive estimated points.

A non-empty sample with no public URLs can still FAIL: the evidence points to the public monitoring report endpoint and records a zero numerator. An empty sample is NOT VERIFIED because there is no basis for a ratio.

## Evidence and data safety

- The evaluator calculates counts from stored records; clients cannot submit or override the numerator or denominator.
- The rolling denominator includes all collected, non-excluded records in the time window, not only records that pass the check.
- Source URLs and up to 20 sample links are retained with each evaluation.
- No private messages, passwords, cookies or personal account data are used as KPI evidence.
- Ad spend, impressions, reach and interactions do not establish service delivery and are not used by this KPI.
- The evaluator does not infer public approval, voter preference or representative public sentiment from social posts.

## API

All routes are protected by the existing `ADMIN_API_TOKEN` middleware:

- `GET /v1/admin/presence/score`
- `GET /v1/admin/presence/criteria`
- `GET /v1/admin/presence/evidence`
- `POST /v1/admin/presence/from-editorial` — legacy route name; runs the automatic public-post structural evaluator. No human editorial decision is read or required.
- `GET /v1/admin/presence/audit/:id`

The legacy manual evidence submission and human-review route are not part of the automatic scoring workflow. Existing records remain preserved for audit history, but do not contribute points unless they are current `auto_pass` evidence generated by a deterministic rule. The six-hour scheduled release smoke workflow uses the repository Actions secret `CAMPTECH_ADMIN_API_TOKEN`; the API base URL is configured in the workflow.

## Migrations

Migration 008 creates the 19 criteria and append-only evidence/audit tables. Migration 009 adds rule version, check details, evaluated timestamps and automatic outcome statuses. Both migrations are additive and repeatable; they do not truncate or replace existing application data. The startup migration runner applies them sequentially inside transactions after checking that the initial CampTech schema exists.
