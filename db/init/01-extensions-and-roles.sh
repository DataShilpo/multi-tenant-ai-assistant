#!/bin/bash
# Runs once, the first time the Postgres volume is created.
# - enables pgvector
# - creates the runtime role the API connects as. It is not a superuser and has
#   NOBYPASSRLS, so Row-Level Security policies (added in Step 1) always apply to it.
set -euo pipefail

psql -v ON_ERROR_STOP=1 -v app_password="${APP_DB_PASSWORD}" \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'EOSQL'
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE ROLE mtai_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE
  PASSWORD :'app_password';

GRANT CONNECT ON DATABASE mtai TO mtai_app;
GRANT USAGE ON SCHEMA public TO mtai_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO mtai_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO mtai_app;
EOSQL
