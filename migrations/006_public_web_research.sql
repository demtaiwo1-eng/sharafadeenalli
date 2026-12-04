-- Additive indexed public-web research store. Existing records and tables are untouched.
CREATE TABLE IF NOT EXISTS public_web_research (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  search_query VARCHAR(240) NOT NULL,
  title VARCHAR(500) NOT NULL,
  snippet TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL UNIQUE,
  source_name VARCHAR(200) NOT NULL DEFAULT 'Unknown',
  published_at TIMESTAMPTZ,
  retrieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  topic VARCHAR(100) NOT NULL DEFAULT 'General',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS public_web_research_published_idx ON public_web_research (COALESCE(published_at, retrieved_at) DESC);
CREATE INDEX IF NOT EXISTS public_web_research_topic_idx ON public_web_research (topic, retrieved_at DESC);
CREATE INDEX IF NOT EXISTS public_web_research_source_idx ON public_web_research (source_name, retrieved_at DESC);
