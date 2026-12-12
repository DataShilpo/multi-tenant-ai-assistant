# Scope

One sentence: every business gets its own AI assistant trained on its own documents,
embeddable on its website, with its data isolated from every other business and its usage metered.

## In scope (MVP)

- Login and teams: JWT auth, workspaces, member invitations, roles (owner, admin, member)
- Knowledge base: PDF upload, background chunking and embedding, pgvector storage
- Assistant: answers with source citations, says "I don't know" when the documents do not answer, streams the reply
- Embed widget: one script tag, a public key, an allowed-origins list
- Usage and quotas: per-workspace monthly queries and tokens, clear message when the limit is hit
- Dashboard: document management, chat playground, usage page

## Out of scope (on purpose)

- Real payments (Stripe). Plans and quotas are shown, billing comes later.
- Model fine-tuning, voice, other channels (WhatsApp and so on)
- Multi-model routing (a separate portfolio project that can sit in front of this later)

## Definition of done for the project

See the checklist at the end of the build plan document. The short version: live link, 2-minute
video, `docker compose up` works on a clean clone, README results table contains only numbers you measured.

## Step 0 done when

- A fresh clone runs `docker compose up -d` and both services report healthy
- The `vector` extension exists and the `mtai_app` role exists
- ERD, architecture note, scope note and README draft are committed
