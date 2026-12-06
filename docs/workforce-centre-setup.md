# CampTech Workforce Centre — operator setup

The Workforce Centre is a private operations area inside the existing CampTech application. It is not a separate project and it does not replace the public dashboard.

## Deployment order

1. Merge and deploy the backend Workforce API before the matching frontend; require passing CI and explicit release-owner authorization.
2. The existing Render start command runs `npm run migrate && npm start`. Migrations `011_private_workforce_centre.sql`, `012_persistent_field_reports.sql` and `013_workforce_mfa.sql` are additive. They create workforce and field-report tables without modifying campaign monitoring, public posts, project records or existing analytics tables.
3. Confirm the existing `ADMIN_API_TOKEN` is configured in the CampTech Render service environment. Do not put it in GitHub source, public frontend configuration, a chat message or a screenshot.
4. Set `WORKFORCE_MFA_ENCRYPTION_KEY` in the same private Render environment. Generate a 32-byte key encoded as base64 (for example, `openssl rand -base64 32`). Never commit or share the real value. The API uses it to encrypt authenticator secrets with AES-256-GCM. Back up the key securely; changing it without a planned account re-enrollment will make existing authenticator secrets unreadable.
5. Deploy the matching frontend after the API is live.
6. Open the Workforce Centre from the CampTech dashboard. If no owner exists, the one-time bootstrap form appears only when the server-side administrator key is configured.
7. Enter the existing administrator API key in the bootstrap form and create the first owner email/password. The key is sent only to the API for that one-time request and is not saved by the browser.
8. After the owner is created, bootstrap is permanently disabled while a workforce account exists. The owner must sign in, enroll an authenticator app, verify a six-digit TOTP code and securely save the one-time recovery codes before any workforce records can be accessed.

## Account and session model

- Passwords are stored as salted scrypt hashes; plaintext passwords are never stored.
- Login issues an opaque 8-hour session token. Only its SHA-256 hash is stored in PostgreSQL.
- The browser holds the token in memory only. Reloading the page requires signing in again.
- Roles: owner, admin, director, specialist, reviewer and viewer.
- Team accounts are created by an authorised owner/admin. A random temporary password is shown once; the administrator must pass it securely to the team member. There is no email delivery service configured in this release.
- Users can change their own password after confirming the current password; other active sessions are revoked while the current session remains active.
- Multi-factor authentication is mandatory for every workforce account. Users enroll a TOTP authenticator; the secret is encrypted at rest with AES-256-GCM using `WORKFORCE_MFA_ENCRYPTION_KEY`. Ten one-time recovery codes are issued at enrollment; only SHA-256 hashes are stored. Login accepts a six-digit authenticator code or an unused recovery code.
- Owner/admin password reset revokes the target user's existing sessions and returns a temporary password once.

## Assignment lifecycle

Queued → in progress / blocked → submitted → independent review → approved, changes requested or rejected.

A report can include a summary, outcome, evidence URLs, commit SHA and test results. A reviewer cannot review their own assignment or an assignment they created. Audit events are append-only at the database trigger level.

## Persistent field reporting

- The public Field Report page can save offline drafts on the current device; those drafts are not central submissions.
- Official submissions are made after Workforce Centre sign-in and are stored in `workforce_field_reports`.
- Each report records its category, LGA/area, optional ward, observation, optional HTTP(S) source URL, accuracy confirmation, submitter and timestamp.
- Authenticated team members can submit reports. Owner, admin, director and reviewer roles can view the shared report register; specialists see their own submissions.
- Owner, admin and reviewer roles can independently verify, request clarification or reject a submitted report. A submitter cannot review their own report.
- Submission and review events are recorded in the append-only workforce audit trail. Do not include private personal information in report text.

## AI role profiles

The 12 seeded profiles are capability specifications used to route and track work. They do not represent 12 separately provisioned autonomous agents, real human CVs, professional licences or verified 30-year/200-product histories. Execution must be evidenced in an assignment report and independently reviewed. Clinical, legal and formal human-research judgements require qualified human professionals.

## Release and operational cautions

- Keep CORS limited to the actual CampTech website origin in the existing Render environment.
- Keep HTTPS enabled.
- Do not share administrator keys or temporary passwords in issue comments or public repositories.
- The frontend and backend pull requests must be deployed together; the interface reports service errors rather than inventing data if the API is unavailable.
- Workforce access is blocked until MFA enrollment is complete. If `WORKFORCE_MFA_ENCRYPTION_KEY` is absent or invalid, enrollment fails closed; do not remove this requirement for convenience.
- Do not claim production readiness until the first-owner bootstrap, login, role permissions, assignment creation, persistent field-report submission, independent review, audit visibility and logout have been tested against the deployed service.
