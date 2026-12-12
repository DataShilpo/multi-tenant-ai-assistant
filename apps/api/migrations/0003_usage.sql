-- Step 5: usage metering (one row per question) and the lookup used by the public widget endpoint.

CREATE TABLE usage_events (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  assistant_id      uuid NOT NULL,
  source            text NOT NULL CHECK (source IN ('dashboard', 'widget')),
  answered          boolean NOT NULL,
  prompt_tokens     integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  latency_ms        integer NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, assistant_id) REFERENCES assistants (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX usage_events_workspace_time_idx ON usage_events (workspace_id, created_at);

ALTER TABLE usage_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_events FORCE ROW LEVEL SECURITY;
CREATE POLICY usage_events_current ON usage_events
  USING (workspace_id = app_workspace_id()) WITH CHECK (workspace_id = app_workspace_id());
GRANT SELECT, INSERT ON usage_events TO mtai_app; -- append-only for the app: no UPDATE or DELETE

-- The widget knows only a public key, not a workspace. This is the one door from "key" to "tenant":
-- it returns exactly one assistant's settings for an exact key match, nothing else.
CREATE FUNCTION resolve_public_key(p_key text)
RETURNS TABLE (workspace_id uuid, assistant_id uuid, name text, system_prompt text, allowed_origins text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.workspace_id, a.id, a.name, a.system_prompt, a.allowed_origins FROM public.assistants a WHERE a.public_key = p_key;
$$;
REVOKE ALL ON FUNCTION resolve_public_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_public_key(text) TO mtai_app;
