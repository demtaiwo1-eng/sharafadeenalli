-- Auditable public-information presence KPI. Additive only; preserves all existing records.
CREATE TABLE IF NOT EXISTS public.presence_kpi_criteria (
  criterion_key TEXT PRIMARY KEY,
  component_key TEXT NOT NULL CHECK (component_key IN ('official_information','search_discoverability','publishing_accessibility','verified_activity','platform_coverage','enquiry_responsiveness')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  points NUMERIC(5,2) NOT NULL CHECK (points > 0),
  freshness_days INTEGER NOT NULL CHECK (freshness_days BETWEEN 1 AND 365),
  display_order INTEGER NOT NULL
);

INSERT INTO public.presence_kpi_criteria
(criterion_key, component_key, title, description, points, freshness_days, display_order)
VALUES
('official_site_reachability','official_information','Official site availability','Check the official public website over HTTPS and record the test result.',5,7,1),
('official_profile_accuracy','official_information','Official profile accuracy','Check required public identity, role and biography fields against an authoritative source.',5,30,2),
('official_contact_links','official_information','Official contact and link integrity','Check listed public contact routes and official social links for accuracy and reachability.',5,30,3),
('search_indexability','search_discoverability','Search indexability','Check robots directives, canonical URL, sitemap and page crawlability.',5,14,4),
('search_index_coverage','search_discoverability','Search index coverage','Record the number of eligible official pages confirmed indexed against pages submitted for indexing.',5,30,5),
('search_metadata','search_discoverability','Search metadata completeness','Audit page titles, descriptions, headings and structured metadata on eligible pages.',5,30,6),
('broken_link_audit','search_discoverability','Broken-link audit','Record valid internal and official outbound links against all links tested.',5,14,7),
('publishing_cadence','publishing_accessibility','Publishing cadence','Record approved, factual public updates published on schedule against the planned updates in the period.',8,30,8),
('content_accessibility','publishing_accessibility','Content accessibility','Audit sampled updates for captions/transcripts where needed, meaningful alt text and readable formatting.',6,30,9),
('source_attribution','publishing_accessibility','Source attribution and factual review','Record sampled public updates with traceable sources and completed human factual review.',6,30,10),
('verified_public_updates','verified_activity','Verified public updates','Count public updates with current human verification and attributable primary or corroborating evidence.',8,30,11),
('project_milestone_evidence','verified_activity','Project milestone evidence','Count reported project milestones with dated, attributable evidence and explicit completion status.',7,60,12),
('public_activity_evidence','verified_activity','Public activity evidence','Count dated public activity records with a source URL and clear reported-versus-confirmed status.',5,30,13),
('official_channel_inventory','platform_coverage','Official channel inventory','Record official public channels confirmed by an authoritative cross-link or owner confirmation.',5,90,14),
('channel_sync_health','platform_coverage','Channel connection and sync health','Record official channels successfully authenticated and checked within the freshness window.',5,7,15),
('recent_channel_updates','platform_coverage','Recent public channel updates','Record channels with at least one attributable public update in the reporting period against channels expected to publish.',5,30,16),
('enquiry_assignment','enquiry_responsiveness','Enquiry ownership','Record public enquiries assigned to a responsible team member against enquiries received.',3,30,17),
('enquiry_response_sla','enquiry_responsiveness','Enquiry response timeliness','Record enquiries receiving a documented human response within the published service target.',4,30,18),
('enquiry_backlog','enquiry_responsiveness','Unresolved enquiry backlog','Record enquiries resolved or explicitly updated against enquiries due for action in the period.',3,30,19)
ON CONFLICT (criterion_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.presence_kpi_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  criterion_key TEXT NOT NULL REFERENCES public.presence_kpi_criteria(criterion_key) ON DELETE RESTRICT,
  numerator BIGINT NOT NULL CHECK (numerator >= 0),
  denominator BIGINT NOT NULL CHECK (denominator > 0),
  CHECK (numerator <= denominator),
  evidence_url TEXT NOT NULL,
  evidence_notes TEXT NOT NULL CHECK (length(btrim(evidence_notes)) >= 20),
  evidence_type TEXT NOT NULL DEFAULT 'manual_audit' CHECK (evidence_type IN ('manual_audit','system_check','platform_export','official_record')),
  observed_at TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','verified','rejected')),
  submitted_by TEXT NOT NULL DEFAULT 'CampTech operator',
  verified_by TEXT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (valid_until > observed_at),
  CHECK ((verification_status = 'verified' AND verified_by IS NOT NULL AND verified_at IS NOT NULL) OR verification_status <> 'verified')
);
CREATE INDEX IF NOT EXISTS presence_kpi_evidence_latest_idx
  ON public.presence_kpi_evidence(criterion_key, verification_status, observed_at DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS presence_kpi_evidence_pending_idx
  ON public.presence_kpi_evidence(verification_status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.presence_kpi_audit (
  id BIGSERIAL PRIMARY KEY,
  evidence_id UUID NOT NULL REFERENCES public.presence_kpi_evidence(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('submitted','verified','rejected')),
  actor_label TEXT NOT NULL,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS presence_kpi_audit_evidence_idx
  ON public.presence_kpi_audit(evidence_id, created_at DESC);

-- Keep the configured KPI criteria at exactly 100 possible points.
DO $$
DECLARE total_points NUMERIC(7,2);
BEGIN
  SELECT SUM(points) INTO total_points FROM public.presence_kpi_criteria;
  IF total_points <> 100 THEN
    RAISE EXCEPTION 'Presence KPI criteria must total 100 points; found %', total_points;
  END IF;
END $$;

-- Append-only audit history: prevent routine UPDATE/DELETE through the application database role.
CREATE OR REPLACE FUNCTION public.prevent_presence_kpi_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'presence_kpi_audit is append-only';
END;
$$;
DROP TRIGGER IF EXISTS presence_kpi_audit_no_mutation ON public.presence_kpi_audit;
CREATE TRIGGER presence_kpi_audit_no_mutation
BEFORE UPDATE OR DELETE ON public.presence_kpi_audit
FOR EACH ROW EXECUTE FUNCTION public.prevent_presence_kpi_audit_mutation();
