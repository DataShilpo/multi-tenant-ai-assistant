import os
from dataclasses import dataclass


def _int(name: str, default: int) -> int:
    return int(os.environ.get(name, default))


def _float(name: str, default: float) -> float:
    return float(os.environ.get(name, default))


@dataclass(frozen=True)
class Settings:
    database_url: str
    internal_api_key: str
    embedding_provider: str  # fake | ollama | openai
    llm_provider: str  # fake | ollama | openai
    ollama_url: str
    ollama_embedding_model: str
    ollama_chat_model: str
    ollama_num_ctx: int
    ollama_keep_alive: str
    max_context_chars: int
    openai_api_key: str
    openai_base_url: str
    openai_embedding_model: str
    openai_chat_model: str
    embedding_dimensions: int
    top_k: int
    min_score: float
    max_history_turns: int
    llm_timeout_seconds: float

    @staticmethod
    def load() -> "Settings":
        return Settings(
            database_url=os.environ.get("DATABASE_URL", ""),
            internal_api_key=os.environ.get("AI_INTERNAL_KEY", ""),
            embedding_provider=os.environ.get("EMBEDDING_PROVIDER", "fake"),
            llm_provider=os.environ.get("LLM_PROVIDER", "fake"),
            ollama_url=os.environ.get("OLLAMA_URL", "http://localhost:11434"),
            ollama_embedding_model=os.environ.get("OLLAMA_EMBEDDING_MODEL", "nomic-embed-text"),
            ollama_chat_model=os.environ.get("OLLAMA_CHAT_MODEL", "qwen2.5:7b"),
            ollama_num_ctx=_int("OLLAMA_NUM_CTX", 8192),
            ollama_keep_alive=os.environ.get("OLLAMA_KEEP_ALIVE", "30m"),
            max_context_chars=_int("RAG_MAX_CONTEXT_CHARS", 6000),
            openai_api_key=os.environ.get("OPENAI_API_KEY", ""),
            openai_base_url=os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1"),
            openai_embedding_model=os.environ.get("OPENAI_EMBEDDING_MODEL", "text-embedding-3-small"),
            openai_chat_model=os.environ.get("OPENAI_CHAT_MODEL", "gpt-4o-mini"),
            embedding_dimensions=768,
            top_k=_int("RAG_TOP_K", 5),
            min_score=_float("RAG_MIN_SCORE", 0.25),
            max_history_turns=_int("RAG_MAX_HISTORY_TURNS", 6),
            llm_timeout_seconds=_float("LLM_TIMEOUT_SECONDS", 300),
        )

    def validate(self) -> None:
        if not self.database_url:
            raise RuntimeError("DATABASE_URL is required")
        if len(self.internal_api_key) < 16:
            raise RuntimeError("AI_INTERNAL_KEY is required (at least 16 characters)")
        if self.embedding_provider not in ("fake", "ollama", "openai"):
            raise RuntimeError("EMBEDDING_PROVIDER must be fake, ollama or openai")
        if self.llm_provider not in ("fake", "ollama", "openai"):
            raise RuntimeError("LLM_PROVIDER must be fake, ollama or openai")
        if "openai" in (self.embedding_provider, self.llm_provider) and not self.openai_api_key:
            raise RuntimeError("OPENAI_API_KEY is required when a provider is openai")
