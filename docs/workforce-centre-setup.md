# CampTech Workforce Centre — operator setup

The Workforce Centre is a private operations area inside the existing CampTech application. It is not a separate project and it does not replace the public dashboard.

## Deployment order

1. Merge and deploy the backend Workforce API pull request only after CI and an independent maintainer review pass.
2. The existing Render start command runs `npm run migrate && npm start`. Migration `011_private_workforce_centre.sql` is additive and creates only `workforce_*` tables. It does not modify campaign monitoring, public posts, project records or existing analytics tables.
3. Confirm the existing `ADMIN_API_TOKEN` is configured in the CampTech Render service environment. Do not put it in GitHub source, public frontend configuration, a chat message or a screenshot.
4. Deploy the matching frontend pull request after the API is live.
5. Open the Workforce Centre from the CampTech dashboard. If no owner exists, the one-time bootstrap form appears only when the server-side administrator key is configured.
6. Enter the existing administrator API key in the bootstrap form and create the first owner email/password. The key is sent only to the API for that one-time request and is not saved by the browser.
7. After the owner is created, bootstrap is permanently disabled while a workforce account exists. Sign in with the owner email/password instead.

## Account and session model

- Passwords are stored as salted scrypt hashes; plaintext passwords are never stored.
- Login issues an opaque 8-hour session token. Only its SHA-256 hash is stored in PostgreSQL.
- The browser holds the token in memory only. Reloading the page requires signing in again.
- Roles: owner, admin, director, specialist, reviewer and viewer.
- Team accounts are created by an authorised owner/admin. A random temporary password is shown once; the administrator must pass it securely to the team member. There is no email delivery service configured in this release.
- Users can change their own password after confirming the current password; other active sessions are revoked while the current session remains active.
- Owner/admin password reset revokes the target user's existing sessions and returns a temporary password once.

## Assignment lifecycle

Queued → in progress / blocked → submitted → independent review → approved, changes requested or rejected.

A report can include a summary, outcome, evidence URLs, commit SHA and test results. A reviewer cannot review their own assignment or an assignment they created. Audit events are append-only at the database trigger level.

## AI role profiles

The 12 seeded profiles are capability specifications used to route and track work. They do not represent 12 separately provisioned autonomous agents, real human CVs, professional licences or verified 30-year/200-product histories. Execution must be evidenced in an assignment report and independently reviewed. Clinical, legal and formal human-research judgements require qualified human professionals.

## Release and operational cautions

- Keep CORS limited to the actual CampTech website origin in the existing Render environment.
- Keep HTTPS enabled.
- Do not share administrator keys or temporary passwords in issue comments or public repositories.
- The frontend and backend pull requests must be deployed together; the interface reports service errors rather than inventing data if the API is unavailable.
- Do not claim production readiness until the first-owner bootstrap, login, role permissions, assignment creation, report submission, independent review and logout have been tested against the deployed service.
