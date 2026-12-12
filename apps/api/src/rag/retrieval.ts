import { sql } from "drizzle-orm";
import type { Tx } from "../db/client.js";

export interface RetrievedChunk {
  id: string;
  documentId: string;
  content: string;
  page: number | null;
  /** Cosine similarity, higher is closer (1 = identical direction). */
  score: number;
}

/**
 * Nearest chunks of one assistant. Must run inside withContext({ workspaceId }): RLS restricts the
 * rows to that workspace, and the explicit workspace_id condition below keeps the query correct
 * even if it were ever run by a role that bypasses RLS.
 */
export async function searchChunks(tx: Tx, assistantId: string, queryEmbedding: number[], limit = 5): Promise<RetrievedChunk[]> {
  const vec = `[${queryEmbedding.join(",")}]`;
  const result = await tx.execute(sql`
    select id, document_id, content, (metadata->>'page')::int as page,
           1 - (embedding <=> ${vec}::vector) as score
      from chunks
     where workspace_id = app_workspace_id()
       and assistant_id = ${assistantId}
     order by embedding <=> ${vec}::vector
     limit ${limit}`);
  return (result.rows as { id: string; document_id: string; content: string; page: number | null; score: number }[]).map((r) => ({
    id: r.id,
    documentId: r.document_id,
    content: r.content,
    page: r.page,
    score: Number(r.score),
  }));
}
