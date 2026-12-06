-- Persistent, access-controlled field reports for CampTech.
CREATE TABLE IF NOT EXISTS public.workforce_field_reports (
  id BIGSERIAL PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN (
    'Event update',
    'Infrastructure or service issue',
    'Public information correction',
    'Safety observation',
    'Other observation'
  )),
  lga TEXT NOT NULL CHECK (length(trim(lga)) BETWEEN 2 AND 100),
  ward TEXT NOT NULL DEFAULT '' CHECK (length(ward) <= 100),
  description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 20 AND 3000),
  source_url TEXT,
  accuracy_confirmed BOOLEAN NOT NULL DEFAULT FALSE CHECK (accuracy_confirmed = TRUE),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','verified','changes_requested','rejected')),
  submitted_by BIGINT NOT NULL REFERENCES public.workforce_users(id),
  reviewed_by BIGINT REFERENCES public.workforce_users(id),
  review_note TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (source_url IS NULL OR source_url ~* '^https?://')
);
CREATE INDEX IF NOT EXISTS workforce_field_reports_created_idx
  ON public.workforce_field_reports(created_at DESC);
CREATE INDEX IF NOT EXISTS workforce_field_reports_lga_idx
  ON public.workforce_field_reports(lower(lga), created_at DESC);
CREATE INDEX IF NOT EXISTS workforce_field_reports_status_idx
  ON public.workforce_field_reports(status, created_at DESC);
