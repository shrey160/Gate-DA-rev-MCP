-- Gate-DA-MCP initial schema migration
-- Idempotent, RLS-enabled, least-privilege setup for study_state, study_logs,
-- study_docs, and full-text search via public.search_study_docs().

-- ---------------------------------------------------------------------------
-- Helper trigger function: keep updated_at fresh on UPDATE
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Table: public.study_state (1 row per user, hard cap <= 100 lines)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.study_state (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  content text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT study_state_max_100_lines
    CHECK (cardinality(string_to_array(content, E'\n')) <= 100)
);

ALTER TABLE public.study_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS study_state_select_own ON public.study_state;
CREATE POLICY study_state_select_own
  ON public.study_state
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS study_state_insert_own ON public.study_state;
CREATE POLICY study_state_insert_own
  ON public.study_state
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS study_state_update_own ON public.study_state;
CREATE POLICY study_state_update_own
  ON public.study_state
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- Intentionally NO DELETE policy on public.study_state.

DROP TRIGGER IF EXISTS study_state_set_updated_at ON public.study_state;
CREATE TRIGGER study_state_set_updated_at
  BEFORE UPDATE ON public.study_state
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Table: public.study_logs (strictly append-only per user)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.study_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  entry text NOT NULL CHECK (char_length(trim(entry)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS study_logs_user_created_idx
  ON public.study_logs (user_id, created_at DESC);

ALTER TABLE public.study_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS study_logs_select_own ON public.study_logs;
CREATE POLICY study_logs_select_own
  ON public.study_logs
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS study_logs_insert_own ON public.study_logs;
CREATE POLICY study_logs_insert_own
  ON public.study_logs
  FOR INSERT
  TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

-- Intentionally NO UPDATE or DELETE policies on public.study_logs.

-- ---------------------------------------------------------------------------
-- Table: public.study_docs (synced read-only Markdown library)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.study_docs (
  path text PRIMARY KEY,
  doc_type text NOT NULL
    CHECK (doc_type IN (
      'flashcard',
      'checkpoint',
      'pyq',
      'index',
      'cheatsheet',
      'subject_readme',
      'root_doc'
    )),
  subject text,
  doc_id text,
  title text NOT NULL DEFAULT '',
  content text NOT NULL,
  sha256 text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  search_vector tsvector
    GENERATED ALWAYS AS (
      to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content, ''))
    ) STORED
);

CREATE INDEX IF NOT EXISTS study_docs_search_idx
  ON public.study_docs USING gin (search_vector);

CREATE INDEX IF NOT EXISTS study_docs_lookup_idx
  ON public.study_docs (subject, doc_type, doc_id);

ALTER TABLE public.study_docs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS study_docs_select_authenticated ON public.study_docs;
CREATE POLICY study_docs_select_authenticated
  ON public.study_docs
  FOR SELECT
  TO authenticated
  USING (true);

-- Writes to public.study_docs are performed only via service_role in the sync script.

-- ---------------------------------------------------------------------------
-- Function: public.search_study_docs (full-text search over study_docs)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.search_study_docs(
  search_query text,
  filter_subject text DEFAULT NULL,
  filter_type text DEFAULT NULL,
  max_results int DEFAULT 10
)
RETURNS TABLE (
  path text,
  doc_type text,
  subject text,
  doc_id text,
  title text,
  snippet text,
  rank real
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH q AS (
    SELECT pg_catalog.websearch_to_tsquery('english', pg_catalog.btrim(search_query)) AS query
    WHERE search_query IS NOT NULL
      AND pg_catalog.char_length(pg_catalog.btrim(search_query)) > 0
  )
  SELECT
    d.path,
    d.doc_type,
    d.subject,
    d.doc_id,
    d.title,
    pg_catalog.ts_headline(
      'english',
      d.content,
      q.query,
      'MaxFragments=2, MaxWords=25, MinWords=10'
    ) AS snippet,
    pg_catalog.ts_rank(d.search_vector, q.query)::real AS rank
  FROM public.study_docs AS d
  CROSS JOIN q
  WHERE d.search_vector @@ q.query
    AND (filter_subject IS NULL OR d.subject = filter_subject)
    AND (filter_type IS NULL OR d.doc_type = filter_type)
  ORDER BY rank DESC, d.path ASC
  LIMIT LEAST(GREATEST(COALESCE(max_results, 10), 1), 50);
$$;

-- ---------------------------------------------------------------------------
-- Explicit least-privilege grants
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO authenticated;

REVOKE ALL ON public.study_state, public.study_logs, public.study_docs FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON public.study_state TO authenticated;
GRANT SELECT, INSERT ON public.study_logs TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.study_logs_id_seq TO authenticated;
GRANT SELECT ON public.study_docs TO authenticated;

REVOKE EXECUTE ON FUNCTION public.search_study_docs(text, text, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_study_docs(text, text, text, int) TO authenticated, service_role;

-- set_updated_at() is SECURITY INVOKER, so the calling role needs EXECUTE when the trigger fires on UPDATE.
REVOKE EXECUTE ON FUNCTION public.set_updated_at() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_updated_at() TO authenticated, service_role;
