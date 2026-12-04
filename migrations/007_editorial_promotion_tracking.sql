-- Editorial review and 14-day promotion tracking.
-- Additive only: existing CampTech posts, comments, OAuth records and WhatsApp rows remain untouched.
CREATE TABLE IF NOT EXISTS public.editorial_review_history (
  id BIGSERIAL PRIMARY KEY,
  post_id UUID NOT NULL REFERENCES public.social_posts(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('verified','needs_revision','excluded')),
  selected_for_promotion BOOLEAN NOT NULL DEFAULT FALSE,
  evidence_notes TEXT NOT NULL,
  correction_notes TEXT,
  reviewer_label TEXT NOT NULL DEFAULT 'CampTech reviewer',
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (selected_for_promotion = FALSE OR decision = 'verified')
);
CREATE INDEX IF NOT EXISTS editorial_review_post_recent_idx
  ON public.editorial_review_history(post_id, reviewed_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS public.promotion_programmes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.social_posts(id) ON DELETE RESTRICT,
  title VARCHAR(180) NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','live','paused','completed')),
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  approved_budget NUMERIC(14,2) NOT NULL CHECK (approved_budget > 0),
  currency CHAR(3) NOT NULL,
  approved_by TEXT NOT NULL,
  ad_authorization_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  disclaimer_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  policy_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
  external_ad_reference VARCHAR(180),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_on = starts_on + 13),
  CHECK (ad_authorization_confirmed AND disclaimer_confirmed AND policy_reviewed)
);
CREATE INDEX IF NOT EXISTS promotion_programmes_recent_idx
  ON public.promotion_programmes(created_at DESC);
CREATE INDEX IF NOT EXISTS promotion_programmes_post_idx
  ON public.promotion_programmes(post_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.promotion_daily_metrics (
  id BIGSERIAL PRIMARY KEY,
  programme_id UUID NOT NULL REFERENCES public.promotion_programmes(id) ON DELETE RESTRICT,
  metric_date DATE NOT NULL,
  reach BIGINT NOT NULL DEFAULT 0 CHECK (reach >= 0),
  impressions BIGINT NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  clicks BIGINT NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  interactions BIGINT NOT NULL DEFAULT 0 CHECK (interactions >= 0),
  spend NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (spend >= 0),
  recorded_by TEXT NOT NULL DEFAULT 'CampTech operator',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (programme_id, metric_date)
);
CREATE INDEX IF NOT EXISTS promotion_metrics_date_idx
  ON public.promotion_daily_metrics(programme_id, metric_date);
