const crypto = require("node:crypto");

function normalizePhone(value) {
  const phone = String(value || "").trim().replace(/[\s().-]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(phone)) return phone;
  if (/^[1-9]\d{7,14}$/.test(phone)) return "+" + phone;
  return null;
}

function extractMessageText(message) {
  if (message?.text?.body) return String(message.text.body).slice(0, 12000);
  if (message?.button?.text) return String(message.button.text).slice(0, 12000);
  if (message?.interactive?.button_reply?.title) return String(message.interactive.button_reply.title).slice(0, 12000);
  if (message?.interactive?.list_reply?.title) return String(message.interactive.list_reply.title).slice(0, 12000);
  if (message?.type === "image") return "[Image received]";
  if (message?.type === "audio" || message?.type === "voice") return "[Audio received]";
  if (message?.type === "video") return "[Video received]";
  if (message?.type === "document") return "[Document received]";
  if (message?.type === "location") return "[Location received]";
  return message?.type ? "[" + String(message.type).slice(0, 40) + " received]" : "[Message received]";
}

function signatureIsValid(rawBody, signature, secret) {
  if (!secret || !Buffer.isBuffer(rawBody) || !/^sha256=[a-f0-9]{64}$/i.test(String(signature || ""))) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const supplied = Buffer.from(String(signature), "utf8");
  const calculated = Buffer.from(expected, "utf8");
  return supplied.length === calculated.length && crypto.timingSafeEqual(supplied, calculated);
}

function createWhatsAppRouter({ express, pool, adminRequired }) {
  const router = express.Router();
  const graphVersion = String(process.env.META_GRAPH_API_VERSION || "v27.0");
  const phoneNumberId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();
  const businessAccountId = String(process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || "").trim();
  const accessToken = String(process.env.WHATSAPP_ACCESS_TOKEN || "").trim();

  function configured() {
    return Boolean(phoneNumberId && businessAccountId && accessToken && process.env.META_APP_SECRET && process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN);
  }

  async function graphRequest(path, body) {
    const response = await fetch("https://graph.facebook.com/" + graphVersion + "/" + path, {
      method: "POST",
      headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error?.message || "WhatsApp Cloud API request failed");
      error.status = response.status;
      error.code = data.error?.code || null;
      throw error;
    }
    return data;
  }

  router.get("/status", adminRequired, (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({
      accountMode: "single_camptech_business",
      configured: configured(),
      databaseAvailable: Boolean(pool),
      phoneNumberConfigured: Boolean(phoneNumberId),
      businessAccountConfigured: Boolean(businessAccountId),
      accessTokenConfigured: Boolean(accessToken),
      webhookVerifyTokenConfigured: Boolean(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN),
      appSecretConfigured: Boolean(process.env.META_APP_SECRET),
      callbackUrl: "https://camptech-oyo-api.onrender.com/v1/whatsapp/webhook",
      requiredPermissions: ["whatsapp_business_management", "whatsapp_business_messaging"],
      note: "One CampTech-owned WhatsApp Business account. Messaging is limited to opted-in contacts and Meta's permitted customer-service or approved-template rules."
    });
  });

  router.get("/templates", adminRequired, async (req, res, next) => {
    try {
      if (!configured()) return res.status(503).json({ error: "whatsapp_not_configured" });
      const response = await fetch("https://graph.facebook.com/" + graphVersion + "/" + businessAccountId + "/message_templates?fields=name,status,category,language&limit=100", {
        headers: { Authorization: "Bearer " + accessToken, Accept: "application/json" },
        signal: AbortSignal.timeout(12000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return res.status(response.status).json({ error: data.error?.message || "template_lookup_failed", code: data.error?.code || null });
      res.json({ templates: (data.data || []).map(item => ({ name: item.name, status: item.status, category: item.category, language: item.language })) });
    } catch (error) { next(error); }
  });

  router.get("/conversations", adminRequired, async (req, res, next) => {
    try {
      if (!pool) return res.status(503).json({ error: "database_not_configured" });
      const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 100);
      const result = await pool.query(
        "SELECT c.phone_number, c.display_name, c.opted_in_at, c.opt_in_source, c.opted_out_at, c.last_inbound_at, latest.body AS last_message, latest.direction AS last_direction, latest.status AS last_status, latest.created_at AS last_message_at FROM whatsapp_contacts c LEFT JOIN LATERAL (SELECT body, direction, status, created_at FROM whatsapp_messages m WHERE m.phone_number=c.phone_number ORDER BY m.created_at DESC, m.id DESC LIMIT 1) latest ON TRUE ORDER BY COALESCE(latest.created_at,c.updated_at) DESC LIMIT $1",
        [limit]
      );
      res.json({ conversations: result.rows });
    } catch (error) { next(error); }
  });

  router.get("/conversations/:phone/messages", adminRequired, async (req, res, next) => {
    try {
      if (!pool) return res.status(503).json({ error: "database_not_configured" });
      const phone = normalizePhone(req.params.phone);
      if (!phone) return res.status(400).json({ error: "invalid_e164_phone_number" });
      const result = await pool.query(
        "SELECT wamid, phone_number, direction, message_type, body, status, status_at, error_code, created_at FROM whatsapp_messages WHERE phone_number=$1 ORDER BY created_at DESC, id DESC LIMIT 100",
        [phone]
      );
      res.json({ phoneNumber: phone, messages: result.rows.reverse() });
    } catch (error) { next(error); }
  });

  router.post("/contacts/consent", adminRequired, async (req, res, next) => {
    try {
      if (!pool) return res.status(503).json({ error: "database_not_configured" });
      const phone = normalizePhone(req.body?.phoneNumber);
      const source = String(req.body?.consentSource || "").trim().slice(0, 240);
      const displayName = String(req.body?.displayName || "").trim().slice(0, 160) || null;
      if (!phone || source.length < 3) return res.status(400).json({ error: "phone_and_consent_source_required" });
      const result = await pool.query(
        "INSERT INTO whatsapp_contacts (phone_number, display_name, opted_in_at, opt_in_source, opted_out_at) VALUES ($1,$2,NOW(),$3,NULL) ON CONFLICT (phone_number) DO UPDATE SET display_name=COALESCE(EXCLUDED.display_name,whatsapp_contacts.display_name), opted_in_at=NOW(),opt_in_source=EXCLUDED.opt_in_source,opted_out_at=NULL,updated_at=NOW() RETURNING phone_number,display_name,opted_in_at,opt_in_source,opted_out_at",
        [phone, displayName, source]
      );
      res.status(201).json({ contact: result.rows[0] });
    } catch (error) { next(error); }
  });

  router.post("/messages", adminRequired, async (req, res, next) => {
    try {
      if (!pool) return res.status(503).json({ error: "database_not_configured" });
      if (!configured()) return res.status(503).json({ error: "whatsapp_not_configured" });
      const phone = normalizePhone(req.body?.to);
      const kind = req.body?.type === "template" ? "template" : "text";
      if (!phone) return res.status(400).json({ error: "recipient_must_be_e164" });
      const consent = await pool.query("SELECT opted_in_at,opted_out_at,last_inbound_at FROM whatsapp_contacts WHERE phone_number=$1", [phone]);
      if (!consent.rowCount || !consent.rows[0].opted_in_at || consent.rows[0].opted_out_at) {
        return res.status(403).json({ error: "recipient_opt_in_required", note: "Record the recipient's verified opt-in before sending." });
      }
      const lastInbound = consent.rows[0].last_inbound_at ? new Date(consent.rows[0].last_inbound_at).getTime() : 0;
      const insideServiceWindow = lastInbound > Date.now() - 24 * 60 * 60 * 1000;
      let message;
      if (kind === "template") {
        const name = String(req.body?.templateName || "").trim();
        const language = String(req.body?.language || "en").trim();
        if (!/^[a-zA-Z0-9_]{1,512}$/.test(name) || !/^[a-zA-Z_]{2,16}$/.test(language)) return res.status(400).json({ error: "valid_approved_template_required" });
        message = { messaging_product: "whatsapp", recipient_type: "individual", to: phone, type: "template", template: { name, language: { code: language } } };
      } else {
        const body = String(req.body?.text || "").trim();
        if (!insideServiceWindow) return res.status(403).json({ error: "outside_customer_service_window", note: "Outside the 24-hour service window, use an approved message template." });
        if (!body || body.length > 4096) return res.status(400).json({ error: "message_text_required_max_4096" });
        message = { messaging_product: "whatsapp", recipient_type: "individual", to: phone, type: "text", text: { preview_url: false, body } };
      }
      const data = await graphRequest(phoneNumberId + "/messages", message);
      const wamid = data.messages?.[0]?.id;
      if (!wamid) return res.status(502).json({ error: "meta_did_not_return_message_id" });
      const bodyText = kind === "text" ? message.text.body : "[Template: " + message.template.name + "]";
      await pool.query(
        "INSERT INTO whatsapp_messages (wamid,phone_number,direction,message_type,body,status,payload) VALUES ($1,$2,'outbound',$3,$4,'sent',$5::jsonb) ON CONFLICT (wamid) DO NOTHING",
        [wamid, phone, kind, bodyText, JSON.stringify({ templateName: message.template?.name || null })]
      );
      res.status(202).json({ accepted: true, messageId: wamid, status: "sent" });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: "meta_whatsapp_request_failed", message: error.message, code: error.code });
      next(error);
    }
  });

  router.get("/webhook", (req, res) => {
    const mode = String(req.query["hub.mode"] || "");
    const token = String(req.query["hub.verify_token"] || "");
    const challenge = String(req.query["hub.challenge"] || "");
    const expected = String(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "");
    if (mode === "subscribe" && expected && token === expected && challenge.length <= 500) return res.status(200).type("text/plain").send(challenge);
    return res.sendStatus(403);
  });

  router.post("/webhook", async (req, res, next) => {
    if (!pool) return res.sendStatus(503);
    if (!signatureIsValid(req.rawBody, req.get("x-hub-signature-256"), process.env.META_APP_SECRET)) return res.sendStatus(401);
    try {
      const payload = req.body || {};
      const events = [];
      for (const entry of payload.entry || []) {
        for (const change of entry.changes || []) {
          if (change.field !== "messages") continue;
          const value = change.value || {};
          const eventPhoneId = String(value.metadata?.phone_number_id || "");
          if (phoneNumberId && eventPhoneId && eventPhoneId !== phoneNumberId) continue;
          for (const message of value.messages || []) events.push({ kind: "message", entry, value, message });
          for (const status of value.statuses || []) events.push({ kind: "status", entry, value, status });
        }
      }
      for (const event of events) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
        const eventKey = event.kind === "message" ? String(event.message.id || "") : [event.status.id,event.status.status,event.status.timestamp].join(":");
        if (!eventKey) { await client.query("ROLLBACK"); continue; }
        const inserted = await client.query(
          "INSERT INTO whatsapp_webhook_events (event_key,event_type,payload) VALUES ($1,$2,$3::jsonb) ON CONFLICT (event_key) DO NOTHING RETURNING event_key",
          [eventKey, event.kind, JSON.stringify(event.kind === "message" ? event.message : event.status)]
        );
        if (!inserted.rowCount) { await client.query("COMMIT"); continue; }
        if (event.kind === "message") {
          const phone = normalizePhone(event.message.from);
          if (!phone) { await client.query("ROLLBACK"); continue; }
          const text = extractMessageText(event.message);
          const displayName = String(event.value.contacts?.[0]?.profile?.name || "").slice(0,160) || null;
          await client.query(
            "INSERT INTO whatsapp_contacts (phone_number,display_name,last_inbound_at) VALUES ($1,$2,NOW()) ON CONFLICT (phone_number) DO UPDATE SET display_name=COALESCE(EXCLUDED.display_name,whatsapp_contacts.display_name), last_inbound_at=NOW(),updated_at=NOW()",
            [phone, displayName]
          );
          await client.query(
            "INSERT INTO whatsapp_messages (wamid,phone_number,direction,message_type,body,status,payload,created_at) VALUES ($1,$2,'inbound',$3,$4,'received',$5::jsonb,COALESCE(to_timestamp(NULLIF($6,'')::double precision),NOW())) ON CONFLICT (wamid) DO NOTHING",
            [String(event.message.id), phone, String(event.message.type || "unknown"), text, JSON.stringify(event.message), String(event.message.timestamp || "")]
          );
          if (/^(stop|stopall|unsubscribe|cancel|end|quit)$/i.test(text.trim())) {
            await client.query("UPDATE whatsapp_contacts SET opted_out_at=NOW(),updated_at=NOW() WHERE phone_number=$1", [phone]);
          }
        } else {
          await client.query(
            "UPDATE whatsapp_messages SET status=$2,status_at=COALESCE(to_timestamp(NULLIF($3,'')::double precision),NOW()),error_code=$4 WHERE wamid=$1",
            [String(event.status.id || ""), String(event.status.status || "unknown"), String(event.status.timestamp || ""), String(event.status.errors?.[0]?.code || "")]
          );
        }
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK").catch(() => {});
          throw error;
        } finally {
          client.release();
        }
      }
      res.status(200).json({ received: true, processed: events.length });
    } catch (error) { next(error); }
  });

  return router;
}

module.exports = { createWhatsAppRouter, normalizePhone, extractMessageText, signatureIsValid };
