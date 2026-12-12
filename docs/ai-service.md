# AI service (apps/ai, Python + FastAPI)

Private service: only the Node API calls it, with the header `X-Internal-Key`. It is never published to the internet.

## What one question does

1. Check the assistant exists in that workspace (Row-Level Security, `app.workspace_id` set per transaction).
2. Embed the question. A short follow-up ("and abroad?") gets the previous question added; a full question is searched alone.
3. Vector search in `chunks` (cosine, HNSW), only `ready` documents of this assistant, top `RAG_TOP_K`.
4. **Decide whether we know.** Chunks below `RAG_MIN_SCORE` are dropped. If nothing is left the model is **not called** and the user gets a fixed "I could not find this" reply (Bengali if the question is Bengali). This is the main protection against made-up answers, and it costs nothing.
5. Otherwise the model sees the numbered sources and must answer only from them, cite `[n]`, or output `NOT_FOUND` (which the service turns into the same refusal; the word never reaches the user).
6. Stream tokens. At the end, citations are the `[n]` the answer really used; invented numbers are dropped.

## Prompt-injection stance

Documents are treated as untrusted data in the prompt, and the owner's `systemPrompt` can change tone and scope but sits below the rules. This reduces, not removes, the risk. The evaluation has an injection case; keep adding cases when you find new ones.

## Providers

`EMBEDDING_PROVIDER` and `LLM_PROVIDER`: `fake` (offline, tests), `ollama`, `openai`. The embedding provider must be the same one the worker used when the documents were ingested. Python and Node produce identical `fake` vectors (a test compares them).

## Run

```
cd apps/ai
python -m venv .venv && .venv\Scripts\activate        # PowerShell; Linux/macOS: source .venv/bin/activate
pip install -r requirements-dev.txt
# environment: DATABASE_URL (mtai_app), AI_INTERNAL_KEY, EMBEDDING_PROVIDER, LLM_PROVIDER ... (see .env.example)
python -m app          # http://127.0.0.1:8000
python -m pytest -q
```
