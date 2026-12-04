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
