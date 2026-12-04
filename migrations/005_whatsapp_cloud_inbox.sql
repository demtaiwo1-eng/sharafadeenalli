-- Additive WhatsApp Cloud API inbox. Existing CampTech records are untouched.
CREATE TABLE IF NOT EXISTS whatsapp_contacts (
  wa_id VARCHAR(32) PRIMARY KEY,
  profile_name VARCHAR(160),
  opted_in BOOLEAN NOT NULL DEFAULT FALSE,
  opt_in_source VARCHAR(240),
  opted_in_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS whatsapp_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wa_id VARCHAR(32) NOT NULL REFERENCES whatsapp_contacts(wa_id) ON DELETE RESTRICT,
  phone_number_id VARCHAR(40) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  last_message_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (wa_id, phone_number_id)
);
CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES whatsapp_conversations(id) ON DELETE RESTRICT,
  meta_message_id VARCHAR(180) UNIQUE,
  direction VARCHAR(12) NOT NULL CHECK (direction IN ('inbound','outbound')),
  message_type VARCHAR(32) NOT NULL DEFAULT 'text',
  text_body TEXT NOT NULL DEFAULT '',
  media_id VARCHAR(180),
  delivery_status VARCHAR(24) NOT NULL DEFAULT 'received',
  error_code VARCHAR(80),
  message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS whatsapp_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_hash CHAR(64) NOT NULL UNIQUE,
  object_type VARCHAR(80) NOT NULL,
  field_name VARCHAR(80),
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS whatsapp_conversations_recent_idx ON whatsapp_conversations(last_message_at DESC);
CREATE INDEX IF NOT EXISTS whatsapp_messages_conversation_idx ON whatsapp_messages(conversation_id, message_at DESC);
CREATE INDEX IF NOT EXISTS whatsapp_messages_status_idx ON whatsapp_messages(delivery_status, message_at DESC);
