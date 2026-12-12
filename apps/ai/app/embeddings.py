"""Query embeddings. Must produce vectors comparable with the ones the Node worker stored,
so the same provider and model must be used on both sides (see docs/ingestion.md)."""
import math
from typing import Protocol

import httpx
import regex

from .config import Settings

DIMENSIONS = 768


class EmbeddingError(Exception):
    pass


class Embedder(Protocol):
    name: str

    async def embed(self, text: str) -> list[float]: ...


def _fnv1a_utf16(token: str) -> int:
    """Same hash as the Node code, which walks UTF-16 code units (charCodeAt)."""
    h = 0x811C9DC5
    data = token.encode("utf-16-le")
    for i in range(0, len(data), 2):
        h ^= data[i] | (data[i + 1] << 8)
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


_TOKEN = regex.compile(r"[\p{L}\p{N}]+")


def fake_embedding(text: str) -> list[float]:
    """Hashed bag of words. Identical to fakeEmbedding in apps/api/src/rag/embeddings.ts."""
    v = [0.0] * DIMENSIONS
    for token in _TOKEN.findall(text.lower()):
        h = _fnv1a_utf16(token)
        v[h % DIMENSIONS] += 1.0 if (h & 0x10000) else -1.0
    norm = math.sqrt(sum(x * x for x in v))
    if norm == 0:
        v[0] = 1.0
        norm = 1.0
    return [x / norm for x in v]


class FakeEmbedder:
    name = "fake"

    async def embed(self, text: str) -> list[float]:
        return fake_embedding(text)


def _check(vec: object) -> list[float]:
    if not isinstance(vec, list) or len(vec) != DIMENSIONS:
        size = len(vec) if isinstance(vec, list) else "?"
        raise EmbeddingError(f"Embedding model returned size {size}, expected {DIMENSIONS}")
    return vec


class OllamaEmbedder:
    name = "ollama"

    def __init__(self, base_url: str, model: str, client: httpx.AsyncClient | None = None):
        self.url = base_url.rstrip("/") + "/api/embed"
        self.model = model
        self.client = client or httpx.AsyncClient(timeout=60)

    async def embed(self, text: str) -> list[float]:
        try:
            r = await self.client.post(self.url, json={"model": self.model, "input": [text]})
            r.raise_for_status()
        except httpx.HTTPError as e:
            raise EmbeddingError(f"Embedding service unavailable: {e}") from e
        return _check(r.json().get("embeddings", [None])[0])


class OpenAIEmbedder:
    name = "openai"

    def __init__(self, api_key: str, base_url: str, model: str, client: httpx.AsyncClient | None = None):
        self.url = base_url.rstrip("/") + "/embeddings"
        self.key = api_key
        self.model = model
        self.client = client or httpx.AsyncClient(timeout=60)

    async def embed(self, text: str) -> list[float]:
        try:
            r = await self.client.post(
                self.url,
                headers={"authorization": f"Bearer {self.key}"},
                json={"model": self.model, "input": [text], "dimensions": DIMENSIONS},
            )
            r.raise_for_status()
        except httpx.HTTPError as e:
            raise EmbeddingError(f"Embedding service unavailable: {e}") from e
        return _check(r.json()["data"][0]["embedding"])


def create_embedder(s: Settings) -> Embedder:
    if s.embedding_provider == "ollama":
        return OllamaEmbedder(s.ollama_url, s.ollama_embedding_model)
    if s.embedding_provider == "openai":
        return OpenAIEmbedder(s.openai_api_key, s.openai_base_url, s.openai_embedding_model)
    return FakeEmbedder()
