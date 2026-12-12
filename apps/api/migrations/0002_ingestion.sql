-- Step 2: assistants, documents (also the job queue) and chunks with pgvector.
-- Every tenant table has workspace_id, RLS, and composite foreign keys that make it
-- impossible for a row to point at another workspace's parent row.

CREATE TABLE assistants (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  name            text NOT NULL,
  system_prompt   text NOT NULL DEFAULT '',
  public_key      text NOT NULL UNIQUE,
  allowed_origins text[] NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE INDEX assistants_workspace_idx ON assistants (workspace_id);

-- A document row doubles as its own job: status says where it is in the pipeline.
--   uploaded   waiting for a worker (and not before run_after)
--   processing claimed by a worker; locked_at says when
--   ready      chunks and embeddings are stored
--   failed     gave up; failure_reason says why
CREATE TABLE documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   uuid NOT NULL,
  assistant_id   uuid NOT NULL,
  filename       text NOT NULL,
  size_bytes     integer NOT NULL,
  storage_key    text NOT NULL,
  status         text NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded', 'processing', 'ready', 'failed')),
  failure_reason text,
  attempts       integer NOT NULL DEFAULT 0,
  run_after      timestamptz NOT NULL DEFAULT now(),
  locked_at      timestamptz,
  page_count     integer,
  chunk_count    integer NOT NULL DEFAULT 0,
  uploaded_by    uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, assistant_id) REFERENCES assistants (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX documents_workspace_assistant_idx ON documents (workspace_id, assistant_id);
CREATE INDEX documents_queue_idx ON documents (run_after) WHERE status IN ('uploaded', 'processing');

-- vector(768): OpenAI text-embedding-3-small is asked for 768 dimensions, and Ollama nomic-embed-text
-- is 768 natively. Changing the embedding model to another size needs a new migration.
CREATE TABLE chunks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  assistant_id uuid NOT NULL,
  document_id  uuid NOT NULL,
  chunk_index  integer NOT NULL,
  content      text NOT NULL,
  embedding    vector(768) NOT NULL,
  metadata     jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, chunk_index),
  FOREIGN KEY (workspace_id, document_id) REFERENCES documents (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, assistant_id) REFERENCES assistants (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX chunks_scope_idx ON chunks (workspace_id, assistant_id);
CREATE INDEX chunks_embedding_hnsw ON chunks USING hnsw (embedding vector_cosine_ops);

-- ---------------------------------------------------------------- Row-Level Security
ALTER TABLE assistants ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents  ENABLE ROW LEVEL SECURITY;
ALTER TABLE chunks     ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistants FORCE ROW LEVEL SECURITY;
ALTER TABLE documents  FORCE ROW LEVEL SECURITY;
ALTER TABLE chunks     FORCE ROW LEVEL SECURITY;

CREATE POLICY assistants_current ON assistants
  USING (workspace_id = app_workspace_id()) WITH CHECK (workspace_id = app_workspace_id());
CREATE POLICY documents_current ON documents
  USING (workspace_id = app_workspace_id()) WITH CHECK (workspace_id = app_workspace_id());
CREATE POLICY chunks_current ON chunks
  USING (workspace_id = app_workspace_id()) WITH CHECK (workspace_id = app_workspace_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON assistants, documents, chunks TO mtai_app;

-- ---------------------------------------------------------------- job claiming
-- The worker has to find the next job across ALL workspaces, which RLS forbids for mtai_app.
-- This one function is the only place that crosses tenants. It is SECURITY DEFINER (runs as the
-- migration role, which bypasses RLS), touches only the documents queue columns, and returns just
-- the ids needed to continue. After claiming, the worker does everything else inside a normal
-- workspace context, so RLS applies again.
--
-- FOR UPDATE SKIP LOCKED lets many workers claim at once without ever getting the same row.
-- A 'processing' row whose lock is older than p_lock_timeout_seconds is treated as abandoned
-- (the worker died) and is claimed again.
CREATE FUNCTION claim_next_document(p_lock_timeout_seconds integer DEFAULT 600)
RETURNS TABLE (id uuid, workspace_id uuid, assistant_id uuid, storage_key text, attempts integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  UPDATE public.documents d
     SET status = 'processing', locked_at = now(), attempts = d.attempts + 1, updated_at = now()
   WHERE d.id = (
           SELECT c.id
             FROM public.documents c
            WHERE (c.status = 'uploaded' AND c.run_after <= now())
               OR (c.status = 'processing' AND c.locked_at < now() - make_interval(secs => p_lock_timeout_seconds))
            ORDER BY c.run_after, c.created_at
              FOR UPDATE SKIP LOCKED
            LIMIT 1)
  RETURNING d.id, d.workspace_id, d.assistant_id, d.storage_key, d.attempts;
END;
$$;

REVOKE ALL ON FUNCTION claim_next_document(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_next_document(integer) TO mtai_app;
