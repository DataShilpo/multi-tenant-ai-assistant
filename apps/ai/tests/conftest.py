import os
import uuid

import psycopg
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from psycopg_pool import AsyncConnectionPool

from app.config import Settings
from app.embeddings import FakeEmbedder, fake_embedding
from app.llm import FakeLLM
from app.main import create_app
from app.rag import Rag
from app.retrieval import vector_literal

APP_URL = os.environ.get("DATABASE_URL", "postgres://mtai_app:testpw@127.0.0.1:55432/mtai")
ADMIN_URL = os.environ.get("MIGRATION_DATABASE_URL", "postgres://mtai_admin@127.0.0.1:55432/mtai")
KEY = "test-internal-key-1234567890"


def make_settings(**over) -> Settings:
    base = Settings.load()
    values = {**base.__dict__, "database_url": APP_URL, "internal_api_key": KEY, "min_score": 0.2, "top_k": 5, **over}
    return Settings(**values)


def seed_workspace(pages: dict[str, list[str]], name="WS") -> dict:
    """Creates a workspace with one assistant and one 'ready' document per entry: {filename: [page text, ...]}.
    Runs as the admin role, like the Node worker's output."""
    ws, assistant = str(uuid.uuid4()), str(uuid.uuid4())
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        plan = c.execute("select id from plans where name = 'free'").fetchone()[0]
        c.execute("insert into workspaces (id, name, plan_id) values (%s, %s, %s)", (ws, name, plan))
        c.execute("insert into assistants (id, workspace_id, name, public_key) values (%s, %s, 'Bot', %s)", (assistant, ws, "pk_" + uuid.uuid4().hex))
        for filename, texts in pages.items():
            doc = str(uuid.uuid4())
            c.execute(
                "insert into documents (id, workspace_id, assistant_id, filename, size_bytes, storage_key, status, page_count, chunk_count) "
                "values (%s, %s, %s, %s, 1, %s, 'ready', %s, %s)",
                (doc, ws, assistant, filename, f"{ws}/{doc}.pdf", len(texts), len(texts)),
            )
            for i, text in enumerate(texts):
                c.execute(
                    "insert into chunks (workspace_id, assistant_id, document_id, chunk_index, content, embedding, metadata) "
                    "values (%s, %s, %s, %s, %s, %s::vector, %s::jsonb)",
                    (ws, assistant, doc, i, text, vector_literal(fake_embedding(text)), f'{{"page": {i + 1}}}'),
                )
    return {"workspace": ws, "assistant": assistant}


POLICIES = {
    "Policies.pdf": [
        "Refund policy. Customers can request a refund within thirty days of purchase. Refunds are paid back to the original card within five business days.",
        "Shipping information. Orders ship from our Dhaka warehouse and usually arrive in three days inside Bangladesh.",
    ]
}


@pytest.fixture(scope="session")
def tenant_a():
    return seed_workspace(POLICIES, "A")


@pytest.fixture(scope="session")
def tenant_b():
    return seed_workspace({"Secret.pdf": ["Confidential pricing sheet for workspace B only. Secretword zebrafish."]}, "B")


@pytest_asyncio.fixture(scope="session")
async def pool():
    p = AsyncConnectionPool(APP_URL, min_size=1, max_size=4, open=False)
    await p.open(wait=True)
    yield p
    await p.close()


@pytest.fixture
def rag(pool):
    return Rag(make_settings(), pool, FakeEmbedder(), FakeLLM())


@pytest_asyncio.fixture
async def client(pool):
    s = make_settings()
    app = create_app(s, Rag(s, pool, FakeEmbedder(), FakeLLM()))
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
            yield c
