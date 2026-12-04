-- Automatic, rule-based pass/fail for the public-presence KPI.
-- Additive and repeatable: preserve existing evidence and audit history.
ALTER TABLE public.presence_kpi_evidence
  ADD COLUMN IF NOT EXISTS evaluation_method TEXT NOT NULL DEFAULT 'legacy_manual',
  ADD COLUMN IF NOT EXISTS evaluation_rule_version TEXT,
  ADD COLUMN IF NOT EXISTS evaluation_checks JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS evaluated_at TIMESTAMPTZ;

DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid='public.presence_kpi_evidence'::regclass
      AND contype='c' AND pg_get_constraintdef(oid) ILIKE '%verification_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.presence_kpi_evidence DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.presence_kpi_evidence
  ADD CONSTRAINT presence_kpi_evidence_status_check
  CHECK (verification_status IN ('pending','verified','rejected','auto_pass','auto_fail','unverified'));

DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid='public.presence_kpi_audit'::regclass
      AND contype='c' AND pg_get_constraintdef(oid) ILIKE '%action%'
  LOOP
    EXECUTE format('ALTER TABLE public.presence_kpi_audit DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.presence_kpi_audit
  ADD CONSTRAINT presence_kpi_audit_action_check
  CHECK (action IN ('submitted','verified','rejected','auto_pass','auto_fail','unverified'));

CREATE INDEX IF NOT EXISTS presence_kpi_auto_latest_idx
  ON public.presence_kpi_evidence(criterion_key, verification_status, evaluated_at DESC, created_at DESC);

-- Clarify the three current rules as structural checks, not factual verification.
UPDATE public.presence_kpi_criteria
SET title = CASE criterion_key
  WHEN 'verified_public_updates' THEN 'Public updates with source URLs'
  WHEN 'source_attribution' THEN 'Public URL and substantive text presence'
  WHEN 'public_activity_evidence' THEN 'Subject-name and Oyo-context text match'
  ELSE title END,
description = CASE criterion_key
  WHEN 'verified_public_updates' THEN 'Automated structural check that sampled public-post records contain a public HTTP(S) source URL; this does not verify factual truth.'
  WHEN 'source_attribution' THEN 'Automated structural check that sampled records contain a public URL and at least 40 characters of text; this does not verify factual attribution.'
  WHEN 'public_activity_evidence' THEN 'Automated text-pattern check for a supported subject-name spelling and Oyo geographic context alongside a public URL; this does not prove the underlying activity.'
  ELSE description END
WHERE criterion_key IN ('verified_public_updates','source_attribution','public_activity_evidence');
