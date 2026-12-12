-- Step 1: core tenancy tables, indexes and Row-Level Security.
-- Runs as the migration (admin) role. The API connects as mtai_app, which cannot bypass RLS.

-- ---------------------------------------------------------------- global tables
CREATE TABLE plans (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                text NOT NULL UNIQUE,
  monthly_query_limit integer NOT NULL,
  monthly_token_limit integer NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);

INSERT INTO plans (name, monthly_query_limit, monthly_token_limit)
VALUES ('free', 200, 200000), ('pro', 5000, 5000000);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  name          text NOT NULL DEFAULT '',
  password_hash text NOT NULL,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked', 'deleted')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_unique ON users (lower(email));

-- ---------------------------------------------------------------- tenant tables
CREATE TABLE workspaces (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  plan_id    uuid NOT NULL REFERENCES plans (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role         text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX memberships_user_idx ON memberships (user_id);

CREATE TABLE invitations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  email        text NOT NULL,
  role         text NOT NULL CHECK (role IN ('admin', 'member')),
  token_hash   text NOT NULL UNIQUE,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked')),
  expires_at   timestamptz NOT NULL,
  invited_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invitations_workspace_idx ON invitations (workspace_id);

-- ---------------------------------------------------------------- Row-Level Security
-- The API sets these per transaction with set_config(..., true):
--   app.user_id       the authenticated user
--   app.workspace_id  the workspace the request is acting on (only after membership is verified)
--   app.invite_hash   token hash, only while accepting an invitation
-- Unset or empty values become NULL, and NULL never matches, so a request with no context sees nothing.

CREATE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE FUNCTION app_workspace_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.workspace_id', true), '')::uuid $$;

CREATE FUNCTION app_invite_hash() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.invite_hash', true), '') $$;

ALTER TABLE workspaces  ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspaces  FORCE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE invitations FORCE ROW LEVEL SECURITY;

-- workspaces: act on the current workspace; list the ones I belong to; any signed-in user may create one.
CREATE POLICY workspaces_current ON workspaces
  USING (id = app_workspace_id())
  WITH CHECK (id = app_workspace_id());

CREATE POLICY workspaces_mine ON workspaces FOR SELECT
  USING (id IN (SELECT workspace_id FROM memberships WHERE user_id = app_user_id()));

-- memberships: rows of the current workspace; and, only while NO workspace is set, my own rows
-- (so I can list my workspaces). Policies are OR-ed, so without the "no workspace set" condition a
-- workspace-scoped request would also see my memberships in my other workspaces.
CREATE POLICY memberships_current ON memberships
  USING (workspace_id = app_workspace_id())
  WITH CHECK (workspace_id = app_workspace_id());

CREATE POLICY memberships_mine ON memberships FOR SELECT
  USING (user_id = app_user_id() AND app_workspace_id() IS NULL);

-- invitations: rows of the current workspace; and one invitation looked up by its token hash.
CREATE POLICY invitations_current ON invitations
  USING (workspace_id = app_workspace_id())
  WITH CHECK (workspace_id = app_workspace_id());

CREATE POLICY invitations_by_token ON invitations FOR SELECT
  USING (token_hash = app_invite_hash());

-- ---------------------------------------------------------------- grants
-- ALTER DEFAULT PRIVILEGES from db/init already covers new tables; these make it explicit and safe.
GRANT SELECT ON plans TO mtai_app;
GRANT SELECT, INSERT, UPDATE ON users TO mtai_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON workspaces, memberships, invitations TO mtai_app;
