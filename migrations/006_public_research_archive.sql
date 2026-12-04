-- Additive public web research archive. No existing records are modified or removed.
CREATE TABLE IF NOT EXISTS research_documents (
  canonical_url TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  source_domain TEXT NOT NULL,
  published_at TIMESTAMPTZ,
  content_hash CHAR(64) NOT NULL,
  search_queries TEXT[] NOT NULL DEFAULT '{}',
  review_status TEXT NOT NULL DEFAULT 'needs_review'
    CHECK (review_status IN ('needs_review','verified','excluded')),
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS research_documents_seen_idx ON research_documents(last_seen_at DESC);
CREATE INDEX IF NOT EXISTS research_documents_domain_idx ON research_documents(source_domain);
CREATE INDEX IF NOT EXISTS research_documents_review_idx ON research_documents(review_status);
CREATE INDEX IF NOT EXISTS research_documents_published_idx ON research_documents(published_at DESC);

CREATE TABLE IF NOT EXISTS discovered_search_terms (
  normalized_term TEXT PRIMARY KEY,
  display_term TEXT NOT NULL,
  parent_term TEXT NOT NULL DEFAULT '',
  discovery_method TEXT NOT NULL DEFAULT 'search_result',
  evidence_count INTEGER NOT NULL DEFAULT 1,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS discovered_search_terms_seen_idx ON discovered_search_terms(last_seen_at DESC);
