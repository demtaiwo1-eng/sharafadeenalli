-- CampTech private workforce centre. Additive only; does not alter existing public campaign data.
CREATE TABLE IF NOT EXISTS public.workforce_users (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','director','specialist','reviewer','viewer')),
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.workforce_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.workforce_users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS workforce_sessions_user_idx ON public.workforce_sessions(user_id);
CREATE INDEX IF NOT EXISTS workforce_sessions_expiry_idx ON public.workforce_sessions(expires_at);

CREATE TABLE IF NOT EXISTS public.workforce_agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  specialty TEXT NOT NULL,
  capabilities JSONB NOT NULL DEFAULT '[]'::jsonb,
  seniority_standard TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.workforce_assignments (
  id BIGSERIAL PRIMARY KEY,
  project_key TEXT NOT NULL DEFAULT 'camptech' CHECK (project_key='camptech'),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  acceptance_criteria JSONB NOT NULL DEFAULT '[]'::jsonb,
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','critical')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','in_progress','blocked','submitted','changes_requested','approved','rejected','cancelled')),
  assigned_user_id BIGINT REFERENCES public.workforce_users(id) ON DELETE SET NULL,
  assigned_agent_id TEXT REFERENCES public.workforce_agents(id) ON DELETE SET NULL,
  created_by BIGINT NOT NULL REFERENCES public.workforce_users(id),
  due_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (assigned_user_id IS NOT NULL OR assigned_agent_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS workforce_assignments_status_idx ON public.workforce_assignments(status,updated_at DESC);
CREATE INDEX IF NOT EXISTS workforce_assignments_assignee_idx ON public.workforce_assignments(assigned_user_id,updated_at DESC);

CREATE TABLE IF NOT EXISTS public.workforce_reports (
  id BIGSERIAL PRIMARY KEY,
  assignment_id BIGINT NOT NULL REFERENCES public.workforce_assignments(id) ON DELETE CASCADE,
  submitted_by BIGINT NOT NULL REFERENCES public.workforce_users(id),
  summary TEXT NOT NULL,
  outcome TEXT NOT NULL,
  evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  commit_sha TEXT,
  test_results JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS workforce_reports_assignment_idx ON public.workforce_reports(assignment_id,created_at DESC);

CREATE TABLE IF NOT EXISTS public.workforce_reviews (
  id BIGSERIAL PRIMARY KEY,
  assignment_id BIGINT NOT NULL REFERENCES public.workforce_assignments(id) ON DELETE CASCADE,
  reviewer_id BIGINT NOT NULL REFERENCES public.workforce_users(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved','changes_requested','rejected')),
  notes TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS workforce_reviews_assignment_idx ON public.workforce_reviews(assignment_id,created_at DESC);

CREATE TABLE IF NOT EXISTS public.workforce_audit_events (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id BIGINT REFERENCES public.workforce_users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS workforce_audit_created_idx ON public.workforce_audit_events(created_at DESC);

INSERT INTO public.workforce_agents (id,name,title,specialty,capabilities,seniority_standard) VALUES
('technical-director','AI Technical Director','Technical Director','Architecture, delivery governance and technical risk','["technical strategy","architecture review","delivery planning","risk management"]'::jsonb,'Senior-level capability benchmark; verified through reviewed delivery evidence, not a claimed human employment history.'),
('product-design','Senior Product Designer','Product & UX Director','Product strategy, accessibility and user experience','["product discovery","journey mapping","interaction design","accessibility"]'::jsonb,'Senior-level capability benchmark; verified through reviewed delivery evidence, not a claimed human employment history.'),
('software-architect','Senior Software Architect','Software Architect','System design, integration boundaries and maintainability','["system architecture","API design","technical decisions","scalability"]'::jsonb,'Senior-level capability benchmark; verified through reviewed delivery evidence, not a claimed human employment history.'),
('frontend-engineer','Senior Frontend Engineer','Frontend Engineer','Responsive interfaces, browser performance and accessibility','["HTML CSS JavaScript","responsive UI","browser testing","accessibility"]'::jsonb,'Senior-level capability benchmark; verified through reviewed delivery evidence, not a claimed human employment history.'),
('backend-engineer','Senior Backend Engineer','Backend Engineer','APIs, business logic, integrations and reliability','["Node.js","REST APIs","integration design","error handling"]'::jsonb,'Senior-level capability benchmark; verified through reviewed delivery evidence, not a claimed human employment history.'),
('database-engineer','Senior Database Engineer','Database Engineer','PostgreSQL, migrations, data integrity and performance','["PostgreSQL","schema design","migrations","query optimisation"]'::jsonb,'Senior-level capability benchmark; verified through reviewed delivery evidence, not a claimed human employment history.'),
('security-engineer','Senior Security Engineer','Security Engineer','Identity, access control, secrets and application security','["threat modelling","authentication","authorisation","secure coding"]'::jsonb,'Senior-level capability benchmark; verified through reviewed delivery evidence, not a claimed human employment history.'),
('qa-engineer','Senior QA Engineer','QA & Test Engineer','Automation, regression testing and release verification','["test strategy","Selenium","API testing","regression analysis"]'::jsonb,'Senior-level capability benchmark; verified through reviewed delivery evidence, not a claimed human employment history.'),
('devops-engineer','Senior DevOps Engineer','DevOps & Release Engineer','CI/CD, observability, deployment and rollback readiness','["GitHub Actions","Render","monitoring","release management"]'::jsonb,'Senior-level capability benchmark; verified through reviewed delivery evidence, not a claimed human employment history.'),
('data-analyst','Senior Data & Intelligence Analyst','Data & Intelligence','Research data, measurement quality and evidence reporting','["data quality","analytics","source provenance","reporting"]'::jsonb,'Senior-level capability benchmark; verified through reviewed delivery evidence, not a claimed human employment history.'),
('marketing-director','Senior Marketing & Communications Strategist','Marketing & Communications','Public information strategy, editorial operations and measurement','["communications strategy","editorial planning","media operations","measurement"]'::jsonb,'Senior-level capability benchmark; verified through reviewed delivery evidence, not a claimed human employment history.'),
('human-factors-specialist','Human Factors & Research Ethics Specialist','Human Factors & Research','Usability research, accessibility, informed consent and research ethics','["human factors","research design","consent","ethical review"]'::jsonb,'Senior-level capability benchmark; verified through qualified human-professional review where licensure or clinical judgement is required.')
ON CONFLICT (id) DO NOTHING;

-- Keep the audit history append-only for ordinary application roles.
CREATE OR REPLACE FUNCTION public.prevent_workforce_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'workforce audit events are append-only';
END;
$$;
DROP TRIGGER IF EXISTS workforce_audit_append_only ON public.workforce_audit_events;
CREATE TRIGGER workforce_audit_append_only
BEFORE UPDATE OR DELETE ON public.workforce_audit_events
FOR EACH ROW EXECUTE FUNCTION public.prevent_workforce_audit_mutation();
