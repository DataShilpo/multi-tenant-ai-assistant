import json
import secrets
from contextlib import asynccontextmanager
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from .config import Settings
from .db import open_pool
from .embeddings import create_embedder
from .llm import create_llm
from .rag import ChatRequest, Rag


class Turn(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(max_length=2000)


class ChatBody(BaseModel):
    workspace_id: UUID
    assistant_id: UUID
    question: str = Field(min_length=1, max_length=2000)
    history: list[Turn] = Field(default_factory=list, max_length=20)
    system_prompt: str = Field(default="", max_length=4000)

    def to_request(self) -> ChatRequest:
        return ChatRequest(
            self.workspace_id, self.assistant_id, self.question.strip(), [(t.role, t.content) for t in self.history], self.system_prompt
        )


def sse(kind: str, data: dict) -> str:
    return f"event: {kind}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def create_app(settings: Settings | None = None, rag: Rag | None = None) -> FastAPI:
    settings = settings or Settings.load()
    settings.validate()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        pool = await open_pool(settings.database_url)
        app.state.pool = pool
        app.state.rag = rag or Rag(settings, pool, create_embedder(settings), create_llm(settings))
        print(f"AI service started. embeddings={app.state.rag.embedder.name} llm={app.state.rag.llm.name}", flush=True)
        yield
        await pool.close()

    app = FastAPI(title="mtai-ai", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    def require_key(x_internal_key: Annotated[str | None, Header()] = None) -> None:
        if not x_internal_key or not secrets.compare_digest(x_internal_key, settings.internal_api_key):
            raise HTTPException(status_code=401, detail="unauthorized")

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.get("/ready")
    async def ready():
        try:
            async with app.state.pool.connection() as conn:
                await conn.execute("select 1")
        except Exception:
            return JSONResponse({"status": "database_unavailable"}, status_code=503)
        return {"status": "ok"}

    @app.post("/v1/chat", dependencies=[Depends(require_key)])
    async def chat(body: ChatBody):
        try:
            result = await app.state.rag.answer(body.to_request())
        except RuntimeError as e:
            code = str(e).split(":")[0]
            return JSONResponse({"error": {"code": code, "message": str(e)}}, status_code=404 if code == "assistant_not_found" else 502)
        return result

    @app.post("/v1/chat/stream", dependencies=[Depends(require_key)])
    async def chat_stream(body: ChatBody):
        async def gen():
            async for kind, data in app.state.rag.events(body.to_request()):
                yield sse(kind, data)

        return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    return app
