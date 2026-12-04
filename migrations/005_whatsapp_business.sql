-- CampTech's single owned WhatsApp Business account.
-- Additive only: creates new tables and indexes; does not alter or delete existing records.
CREATE TABLE IF NOT EXISTS public.whatsapp_contacts (
  phone_number TEXT PRIMARY KEY,
  display_name TEXT,
  opted_in_at TIMESTAMPTZ,
  opt_in_source TEXT,
  opted_out_at TIMESTAMPTZ,
  last_inbound_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS whatsapp_contacts_last_inbound_idx
  ON public.whatsapp_contacts(last_inbound_at DESC);

CREATE TABLE IF NOT EXISTS public.whatsapp_messages (
  id BIGSERIAL PRIMARY KEY,
  wamid TEXT NOT NULL UNIQUE,
  phone_number TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  message_type TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'received',
  status_at TIMESTAMPTZ,
  error_code TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS whatsapp_messages_phone_created_idx
  ON public.whatsapp_messages(phone_number,created_at DESC);
CREATE INDEX IF NOT EXISTS public.whatsapp_messages_status_idx
  ON public.whatsapp_messages(status,created_at DESC);

CREATE TABLE IF NOT EXISTS public.whatsapp_webhook_events (
  event_key TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS whatsapp_webhook_events_received_idx
  ON public.whatsapp_webhook_events(received_at DESC);
