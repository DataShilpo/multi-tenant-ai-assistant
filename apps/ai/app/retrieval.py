from dataclasses import dataclass
from uuid import UUID

from psycopg_pool import AsyncConnectionPool


@dataclass
class Source:
    n: int  # the number the model cites, starting at 1
    chunk_id: str
    document_id: str
    filename: str
    page: int | None
    score: float
    content: str


def vector_literal(vec: list[float]) -> str:
    return "[" + ",".join(repr(x) for x in vec) + "]"


async def assistant_exists(pool: AsyncConnectionPool, workspace_id: UUID, assistant_id: UUID) -> bool:
    async with pool.connection() as conn:
        async with conn.transaction():
            await conn.execute("select set_config('app.workspace_id', %s, true)", (str(workspace_id),))
            cur = await conn.execute("select 1 from assistants where id = %s", (str(assistant_id),))
            return await cur.fetchone() is not None


async def search(pool: AsyncConnectionPool, workspace_id: UUID, assistant_id: UUID, query_vec: list[float], limit: int) -> list[Source]:
    """Nearest chunks of one assistant. Runs inside a transaction with the workspace set, so Row-Level
    Security restricts the rows to that workspace; the explicit conditions keep it correct even if RLS were off."""
    vec = vector_literal(query_vec)
    async with pool.connection() as conn:
        async with conn.transaction():
            await conn.execute("select set_config('app.workspace_id', %s, true)", (str(workspace_id),))
            cur = await conn.execute(
                """
                select c.id, c.document_id, d.filename, (c.metadata->>'page')::int,
                       1 - (c.embedding <=> %s::vector) as score, c.content
                  from chunks c
                  join documents d on d.id = c.document_id and d.workspace_id = c.workspace_id
                 where c.workspace_id = %s and c.assistant_id = %s and d.status = 'ready'
                 order by c.embedding <=> %s::vector
                 limit %s
                """,
                (vec, str(workspace_id), str(assistant_id), vec, limit),
            )
            rows = await cur.fetchall()
    return [Source(i + 1, str(r[0]), str(r[1]), r[2], r[3], float(r[4]), r[5]) for i, r in enumerate(rows)]
