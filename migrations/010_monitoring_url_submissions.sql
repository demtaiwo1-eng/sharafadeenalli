-- Additive public-post URL intake and source provenance.
-- Existing social_posts and historical collection records are preserved.
ALTER TABLE public.social_posts
  ADD COLUMN IF NOT EXISTS source_author_id TEXT,
  ADD COLUMN IF NOT EXISTS matched_phrase TEXT,
  ADD COLUMN IF NOT EXISTS match_reason TEXT,
  ADD COLUMN IF NOT EXISTS match_confidence NUMERIC(5,4),
  ADD COLUMN IF NOT EXISTS collection_method VARCHAR(40) NOT NULL DEFAULT 'scheduled_api',
  ADD COLUMN IF NOT EXISTS collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS social_posts_platform_external_idx
  ON public.social_posts(platform, external_id);
CREATE INDEX IF NOT EXISTS social_posts_match_confidence_idx
  ON public.social_posts(match_confidence DESC, published_at DESC);

CREATE TABLE IF NOT EXISTS public.monitoring_url_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submitted_url TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  platform VARCHAR(40) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted','processing','collected','relevant_match','no_match','duplicate','permission_denied','unsupported_url','collection_failed')),
  external_id VARCHAR(240),
  post_id UUID REFERENCES public.social_posts(id) ON DELETE SET NULL,
  post_text TEXT NOT NULL DEFAULT '',
  author_handle VARCHAR(160),
  source_author_id TEXT,
  published_at TIMESTAMPTZ,
  matched_phrase TEXT,
  match_reason TEXT,
  match_confidence NUMERIC(5,4),
  error_code VARCHAR(100),
  status_note TEXT NOT NULL DEFAULT '',
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(platform, canonical_url)
);
CREATE INDEX IF NOT EXISTS monitoring_url_submissions_recent_idx
  ON public.monitoring_url_submissions(submitted_at DESC);
CREATE INDEX IF NOT EXISTS monitoring_url_submissions_status_idx
  ON public.monitoring_url_submissions(status, updated_at DESC);
