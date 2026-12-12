# ERD (Step 0 draft)

Every tenant-owned table carries `workspace_id`. Row-Level Security policies on these
tables are added in Step 1. Column lists are the starting point, not final.

```mermaid
erDiagram
  users ||--o{ memberships : "belongs via"
  workspaces ||--o{ memberships : "has"
  workspaces ||--o{ invitations : "issues"
  workspaces }o--|| plans : "is on"
  workspaces ||--o{ assistants : "owns"
  assistants ||--o{ documents : "has"
  documents ||--o{ chunks : "split into"
  assistants ||--o{ conversations : "serves"
  conversations ||--o{ messages : "contains"
  workspaces ||--o{ usage_events : "is metered by"

  users {
    uuid id PK
    text email UK
    text password_hash
    text status "active | blocked | deleted"
  }
  workspaces {
    uuid id PK
    text name
    uuid plan_id FK
  }
  memberships {
    uuid workspace_id FK
    uuid user_id FK
    text role "owner | admin | member"
  }
  invitations {
    uuid id PK
    uuid workspace_id FK
    text email
    text token_hash
    timestamptz expires_at
    text status "pending | accepted | revoked"
  }
  plans {
    uuid id PK
    text name
    int monthly_query_limit
    int monthly_token_limit
  }
  assistants {
    uuid id PK
    uuid workspace_id FK
    text name
    text system_prompt
    text public_key UK
    text_array allowed_origins
  }
  documents {
    uuid id PK
    uuid workspace_id FK
    uuid assistant_id FK
    text storage_key
    text status "uploaded | processing | ready | failed"
    text failure_reason
  }
  chunks {
    uuid id PK
    uuid workspace_id FK
    uuid document_id FK
    text content
    vector embedding
    jsonb metadata
  }
  conversations {
    uuid id PK
    uuid workspace_id FK
    uuid assistant_id FK
  }
  messages {
    uuid id PK
    uuid workspace_id FK
    uuid conversation_id FK
    text role
    text content
    jsonb citations
    int tokens_in
    int tokens_out
  }
  usage_events {
    uuid id PK
    uuid workspace_id FK
    text type "query | embedding"
    int tokens
    numeric cost
    timestamptz created_at
  }
```

## Open decisions for Step 1

- Embedding dimension: depends on the embedding model chosen. Set it in the migration, not before.
- Soft delete vs hard delete for documents (Module 25 covers soft delete and audit fields).
- Whether `usage_events` is aggregated monthly in a separate table or computed on read.
