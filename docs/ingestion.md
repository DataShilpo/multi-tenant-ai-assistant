# Document ingestion (Step 2)

```
POST .../documents  --> file saved to storage, row inserted (status "uploaded")  --> 202
                                      |
              worker: claim_next_document()  (status "processing", attempts + 1)
                                      |
        read file -> extract text per page -> chunk -> embed -> one transaction:
              mark "ready" + replace the document's chunks (only if this worker still owns the claim)
```

## Why the queue is a table

The `documents` row is the job. One system fewer than a separate queue (Redis/BullMQ), and the upload and the job can never disagree. Redis is kept for rate limits and quotas (Step 5).

- **Claiming** is one SQL function, `claim_next_document`, using `FOR UPDATE SKIP LOCKED`, so many workers can run and none takes the same document. It is `SECURITY DEFINER` because the worker has to look across workspaces; it returns only the ids and the storage key, never content.
- **Crashed workers**: a document stuck in `processing` longer than `JOB_LOCK_TIMEOUT_SECONDS` is claimed again. A worker that keeps crashing on the same file stops after `JOB_MAX_ATTEMPTS`.
- **Safe writes**: every worker write has `WHERE id = ? AND status = 'processing' AND attempts = <my attempt>`. A slow worker that lost its claim, or a document deleted meanwhile, results in no write (`aborted`).
- **Failures**: permanent ones (not a readable PDF, no text because it is a scan, file missing) fail at once. Temporary ones (embedding API down, rate limit) retry with a growing delay (`JOB_RETRY_BACKOFF_SECONDS` x attempt), then fail with a readable reason. A user can `retry` after fixing the cause.

## Chunking

Per page, at most `CHUNK_SIZE` characters, cut at paragraph then sentence (`. ! ? ।`) then word boundaries, with `CHUNK_OVERLAP` characters repeated into the next chunk. Each chunk keeps its page number, which Step 3 uses for citations.

## Known limits

- Scanned PDFs (images) fail with a clear message. OCR is not included.
- Tables are extracted as text in reading order, which can lose structure.
- Local disk storage. `FileStorage` is an interface so S3/R2 can replace it.
- One embedding model for the whole system (768 dimensions). Mixing models in one table gives meaningless search results.
