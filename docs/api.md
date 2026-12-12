# API

Auth is `Authorization: Bearer <jwt>`. Errors look like `{ "error": { "code", "message" } }`.
A workspace you do not belong to answers **404**, the same as a workspace that does not exist.

| Method and path | Who | What |
| --- | --- | --- |
| `GET /health` | anyone | liveness |
| `POST /auth/register` | anyone | `{ email, password (8-72), name? }` returns `{ user, token }` |
| `POST /auth/login` | anyone | `{ email, password }` returns `{ user, token }` |
| `GET /me` | signed in | user and the workspaces they belong to, with role |
| `POST /workspaces` | signed in | `{ name }` creates a workspace on the `free` plan, caller becomes owner |
| `GET /workspaces` | signed in | my workspaces |
| `POST /invitations/accept` | signed in | `{ token }`; the invited email must match the account email |
| `GET /workspaces/:id` | member | workspace, plan limits, my role |
| `GET /workspaces/:id/members` | member | members with roles |
| `PATCH /workspaces/:id/members/:userId` | owner | `{ role: "admin" or "member" }`; the owner's role is fixed |
| `DELETE /workspaces/:id/members/:userId` | see below | remove a member |
| `POST /workspaces/:id/invitations` | owner, admin | `{ email, role }` returns the one-time `token` (admins can invite members only) |
| `GET /workspaces/:id/invitations` | owner, admin | list (token never returned again) |
| `DELETE /workspaces/:id/invitations/:invitationId` | owner, admin | revoke a pending invitation |

Removal rules: the owner cannot be removed; anyone may remove themselves (except the owner); admins may remove members; the owner may remove anyone else.

Invitation emails are not sent yet; the inviter receives the token and shares it. Email delivery is a later step.

## Assistants and documents (Step 2)

| Method and path | Who | What |
| --- | --- | --- |
| `POST /workspaces/:id/assistants` | owner, admin | `{ name, systemPrompt?, allowedOrigins? }` returns the assistant with its public key `pk_...` |
| `GET /workspaces/:id/assistants` | member | list |
| `GET /workspaces/:id/assistants/:aid` | member | one |
| `PATCH /workspaces/:id/assistants/:aid` | owner, admin | any of the fields above |
| `DELETE /workspaces/:id/assistants/:aid` | owner, admin | also deletes its documents, chunks and files |
| `POST /workspaces/:id/assistants/:aid/documents` | owner, admin | multipart, field `file` (PDF, up to `MAX_UPLOAD_MB`). Answers **202**: processing happens in the background |
| `GET .../documents` and `GET .../documents/:did` | member | status: `uploaded`, `processing`, `ready` or `failed` (with `failureReason`) |
| `DELETE .../documents/:did` | owner, admin | removes the chunks and the file |
| `POST .../documents/:did/retry` | owner, admin | queue a `failed` document again (409 if it is not failed) |

`allowedOrigins` are exact browser origins (`https://shop.example.com`; `http` only for localhost). The widget in Step 7 will only answer requests from these origins.
Upload errors: `400 missing_file`, `400 invalid_file` (not a real PDF, checked by content and not by name or type), `413 file_too_large`.

Try it (PowerShell, after `npm run dev` and `npm run worker`; use `curl.exe`, not the `curl` alias):

```
curl.exe -X POST http://localhost:4000/workspaces/$WS/assistants/$A/documents -H "Authorization: Bearer $TOKEN" -F "file=@guide.pdf;type=application/pdf"
curl.exe http://localhost:4000/workspaces/$WS/assistants/$A/documents -H "Authorization: Bearer $TOKEN"
```

## Chat, usage and the public widget API (Steps 3-7)

| Method and path | Who | What |
| --- | --- | --- |
| `POST /workspaces/:id/assistants/:aid/chat` | member | `{ question, history? }`. Server-sent events: `meta` (sources), `token` (text pieces), `done` (answered, citations, usage) or `error`. Counts towards the monthly quota |
| `GET /workspaces/:id/usage` | member | plan, this month's used vs limit (questions, tokens), last 30 days per day, per assistant |
| `GET /public/assistant?key=pk_...` | a website in `allowedOrigins` | `{ name }` for the widget header |
| `POST /public/chat` | a website in `allowedOrigins` | `{ key, question, history? }`, same event stream as above |
| `GET /widget.js` | anyone | the embeddable script |

Errors on chat: `403` origin not allowed (public), `429 rate_limited` (with `Retry-After`), `429 quota_exceeded` (monthly plan limit used up; the answer is not generated), `502/503` model or embedding service down (the quota unit is given back).

Limits (all configurable, see `.env.example`): per signed-in user, per visitor IP and assistant, per assistant overall, plus the monthly plan quota per workspace.
How a request travels: browser -> Nginx -> Express (auth, tenant check, rate limit, quota reservation) -> Python AI service (embed question, search with Row-Level Security, answer, cite) -> events streamed back; usage is recorded when the answer ends.

## How tenant isolation works

1. `authenticate` checks the JWT and that the user is active.
2. `loadTenant` confirms membership with only `app.user_id` set, then stores the verified role.
3. Every workspace query runs in `withContext()`, a transaction that sets `app.user_id` and `app.workspace_id` with `set_config(..., true)`, so they disappear at commit.
4. PostgreSQL Row-Level Security (migration `0001_core.sql`) filters every row by those settings. With no context set, tenant tables return nothing.
5. `tests/rls-db.test.ts` talks to the database directly to prove step 4 holds without any API code.

Registration and login read the global `users` table, which has no tenant data and no RLS.

## Not in this step (on purpose)

Rate limiting and `helmet` (Step 8), refresh tokens and password reset, invitation emails, answering questions (Step 3).
