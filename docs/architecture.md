# Architecture

## Components

| Component | Tech | Location | Responsibility |
| --- | --- | --- | --- |
| Dashboard | Next.js (App Router) | `apps/web` | Auth, workspaces, documents, chat playground, usage |
| Embed widget | Plain script tag | `apps/widget` (Step 7) | Chat on a customer's website via a public key |
| Core API | Express + TypeScript, Drizzle, Zod | `apps/api` | JWT auth, RBAC, tenant middleware, quotas, rate limits |
| Ingestion worker | Node (job queue) | `apps/api` worker entry | Chunking and embedding of uploaded documents |
| **AI service** | **Python, FastAPI, LangChain/LangGraph** | `services/ai` | Retrieval, answer generation, citations, streaming |
| Database | PostgreSQL 16 + pgvector | compose `postgres` | Relational data, vectors, Row-Level Security |
| Cache and queue | Redis 7 | compose `redis` | Quota counters, rate limits, job queue |

## Decision: the AI service is a separate Python service

The Core API never talks to an LLM directly. It validates the caller, checks the quota, then
calls the AI service over HTTP and passes the tenant context (`workspace_id`, `assistant_id`).

Why separate:

- Python is where the AI libraries and the author's strongest skill are.
- Matches the bootcamp's service-to-service module (internal API, service auth, timeouts and retries).
- The AI service can be scaled, replaced or evaluated on its own.

Rules for the boundary (implemented in Step 3):

1. The AI service accepts only requests signed with a service-to-service secret.
2. It never receives a user JWT. It receives an already-checked `workspace_id`.
3. Every vector query it runs filters by `workspace_id` and `assistant_id` before ranking.
4. It reports token counts back so the Core API writes `usage_events`.

## Request flows

- **Chat:** widget or dashboard, then Core API (auth or public key, origin check, quota), then AI service (retrieve, generate, cite), then streamed back.
- **Ingestion:** upload to Core API, file stored under `workspace_id/`, job queued, worker chunks and embeds, rows written to `chunks`, status updated.

## Tenant isolation

Shared schema, `workspace_id` on every tenant table, Postgres Row-Level Security, and an
automated cross-tenant test suite. See the seven rules in the build plan document. The API
connects as `mtai_app`, a role that is not a superuser and cannot bypass RLS.


## Step 2 addition: ingestion

See [ingestion.md](ingestion.md). Tables `assistants`, `documents`, `chunks` carry `workspace_id` and the same RLS pattern as Step 1. `chunks.embedding` is `vector(768)` with an HNSW cosine index; retrieval filters by `workspace_id` and `assistant_id` before ranking.


## Full picture (Steps 3-8)

```mermaid
flowchart LR
  V[Visitor's website<br/>widget.js] -->|/api/public/chat| N
  D[Dashboard<br/>Next.js] -->|/api/...| N
  N[Nginx] --> API[Express API<br/>auth, tenant check,<br/>rate limit, quota]
  API -->|X-Internal-Key| AI[Python AI service<br/>search, answer, cite]
  API --> R[(Redis<br/>counters, limits)]
  API --> PG[(PostgreSQL + pgvector<br/>Row-Level Security)]
  AI --> PG
  W[Worker<br/>PDF to chunks to vectors] --> PG
  W --> FS[(File storage)]
  AI --> M[Ollama / OpenAI]
  W --> M
```

Why these boundaries:

- **Node API owns identity, tenancy, limits and money-like things** (quota). It is the only public backend.
- **Python AI service owns language-model work.** It is private, has no user concept, and only acts on the `workspace_id` the API gives it; the database still enforces isolation through Row-Level Security even if the service had a bug.
- **The worker is the same code base as the API** but a separate process, so a slow PDF never slows a chat.
- **Quota is reserved before the model is called** and given back if nothing was served, so a burst of parallel requests cannot overshoot the plan.
