# CampTech Oyo — single-account WhatsApp Business setup

This integration connects **one CampTech-owned WhatsApp Business Account (WABA)** to the existing CampTech Oyo dashboard. It does not implement customer/client account onboarding or bulk campaign sending.

## What is included

- WhatsApp Cloud API message sending for one recipient at a time.
- Signed webhook verification and inbound message capture.
- Delivery-status updates from Meta.
- A dashboard conversation list and message history.
- Contact opt-in records and automatic opt-out handling for STOP, STOPALL, UNSUBSCRIBE, CANCEL, END and QUIT.
- Approved message-template lookup and sending.
- Administrator-key protection on dashboard API operations.

## Meta app requirements

In the CampTech Meta developer app, add/configure the WhatsApp product and request the access required for the intended production use:

- \`whatsapp_business_management\`
- \`whatsapp_business_messaging\`

Meta App Review and business verification/advanced access may be required before production messaging. Subscribe the WhatsApp Business Account to the \`messages\` webhook field.

## Render environment variables

Set these privately in the existing \`camptech-oyo-api\` service. Never put the values in frontend files, GitHub commits, screenshots or chat.

| Variable | Purpose |
| --- | --- |
| \`WHATSAPP_BUSINESS_ACCOUNT_ID\` | The CampTech WABA ID |
| \`WHATSAPP_PHONE_NUMBER_ID\` | The registered CampTech sender phone-number ID |
| \`WHATSAPP_ACCESS_TOKEN\` | Server-side token with the approved WhatsApp scopes |
| \`WHATSAPP_WEBHOOK_VERIFY_TOKEN\` | A long, random string used only for callback verification |
| \`META_APP_SECRET\` | Existing Meta app secret; validates webhook signatures |
| \`META_GRAPH_API_VERSION\` | Existing Graph API version setting |

The integration never returns or stores the access token in a database. It reads the token from the backend environment at runtime.

## Webhook callback

Configure this callback in the Meta app's WhatsApp webhook settings:

\`https://camptech-oyo-api.onrender.com/v1/whatsapp/webhook\`

- Verify token: the exact private value of \`WHATSAPP_WEBHOOK_VERIFY_TOKEN\`
- Subscribe to: \`messages\`

Meta signs webhook POST requests with the app secret. Requests without a valid \`X-Hub-Signature-256\` are rejected. The webhook processes only the configured CampTech phone-number ID.

## Dashboard

Open **Integrations → WhatsApp Business inbox**.

1. Unlock with the existing CampTech \`ADMIN_API_TOKEN\`.
2. Confirm the readiness checks.
3. Record the evidence/source for a contact's verified opt-in before sending.
4. Select a conversation to view its messages.
5. Use free-form replies only during the 24-hour customer-service window.
6. Outside that window, select a template whose Meta status is \`APPROVED\`.
7. A supported opt-out keyword marks the contact opted out and blocks further sends until a new verified opt-in is recorded.

The dashboard keeps the administrator key in memory only. It is not written to localStorage.

## API routes

All routes below require the existing administrator bearer token except the Meta webhook GET/POST callback:

- \`GET /v1/whatsapp/status\`
- \`GET /v1/whatsapp/conversations\`
- \`GET /v1/whatsapp/conversations/:phone/messages\`
- \`GET /v1/whatsapp/templates\`
- \`POST /v1/whatsapp/contacts/consent\`
- \`POST /v1/whatsapp/messages\`
- \`GET /v1/whatsapp/webhook\` — Meta verification
- \`POST /v1/whatsapp/webhook\` — signed Meta events

## Database preservation and activation gate

Migration \`005_whatsapp_business.sql\` creates only three new WhatsApp-specific tables and indexes:

- \`whatsapp_contacts\`
- \`whatsapp_messages\`
- \`whatsapp_webhook_events\`

It does not alter or delete existing CampTech tables or records. **The migration has not been executed.** The existing Render start command runs \`npm run migrate\` automatically, so merging/deploying this backend PR will apply the migration. Obtain explicit approval before merging the backend PR or allowing that deployment.

## Verification

Backend CI runs Node syntax checks and tests for phone normalization, message text extraction and Meta HMAC signature validation. The frontend PR adds Selenium/Chromium checks for the dashboard inbox and consent controls. These tests do not prove live Meta account access; that requires the real CampTech WABA credentials, webhook subscription and Meta-approved permissions.
