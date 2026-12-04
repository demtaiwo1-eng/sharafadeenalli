# CampTech WhatsApp Business Cloud API setup

CampTech uses **one WhatsApp Business Account (WABA)** owned and operated by CampTech. This implementation does not onboard third-party client WABAs.

## Render environment variables

Set these privately in the CampTech API service:

- `WHATSAPP_BUSINESS_ACCOUNT_ID`: the CampTech WABA ID.
- `WHATSAPP_PHONE_NUMBER_ID`: the registered CampTech business phone-number ID.
- `WHATSAPP_ACCESS_TOKEN`: a long-lived Meta System User access token with the approved WhatsApp assets assigned. Do not put it in the frontend, GitHub, chat, or screenshots.
- `META_APP_ID` and `META_APP_SECRET`.
- `META_WEBHOOK_VERIFY_TOKEN`: a long random verification value.
- `META_GRAPH_API_VERSION=v27.0`.
- `ADMIN_API_TOKEN`: a separate long random API administration secret.

The API can use `META_SYSTEM_USER_TOKEN` as a fallback for the WhatsApp token only if that token has the required WhatsApp scopes and WABA asset access.

## Meta App configuration

1. In the CampTech Meta app, add WhatsApp and configure the WhatsApp Business Platform product.
2. Set the callback URL to `https://camptech-oyo-api.onrender.com/v1/webhooks/meta`.
3. Use the exact `META_WEBHOOK_VERIFY_TOKEN` value stored privately in Render.
4. Subscribe the app to the `whatsapp_business_account` object and the `messages` field.
5. Complete business verification, app review and Advanced Access as Meta requires for the intended production use.
6. Confirm the CampTech WABA and phone-number asset are assigned to the System User that owns the access token.

The same callback verifies and accepts the existing Page and Instagram webhooks plus WhatsApp Business Account message events.

## Inbox and message safeguards

- Incoming messages and delivery/read/failure statuses are stored in the additive WhatsApp tables.
- The inbox endpoints require the server-side `ADMIN_API_TOKEN`; never expose that token in a public page or commit it.
- Outbound messages are blocked unless the recipient has an explicit recorded opt-in.
- Free-form text replies are accepted only within the 24-hour customer-service window after an inbound message.
- Outside that window, use an approved WhatsApp message template.
- Template listing uses the WABA's `message_templates` edge.
- This implementation does not send bulk messages or contact people merely because their phone numbers appeared in public posts.

## API endpoints

- `GET /v1/whatsapp/status` — non-secret setup readiness.
- `GET /v1/whatsapp/inbox` — admin-authenticated recent conversations.
- `POST /v1/whatsapp/contacts/opt-in` — admin-authenticated, auditable opt-in record.
- `POST /v1/whatsapp/messages` — admin-authenticated send with opt-in and 24-hour/template checks.
- `GET /v1/whatsapp/templates` — admin-authenticated approved-template listing.
- `GET|POST /v1/webhooks/meta` — Meta webhook verification and signed event intake.

## Monitoring freshness

The browser dashboard should refresh the collected feed every five seconds. Meta webhook notifications trigger immediate permitted Facebook/Instagram collection; WhatsApp message events are stored immediately. The scheduled multi-provider collector remains subject to its configured interval, provider quotas and API availability. A five-second browser refresh is not a guarantee that a third-party platform exposes every new post within five seconds.

Meta Graph API does not provide unrestricted search across every public Facebook or Instagram post, private profile, or private group. Public Page monitoring requires the relevant Meta access approval. Other sources are limited to their own public search/feed APIs.
