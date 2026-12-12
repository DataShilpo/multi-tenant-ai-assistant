"""The answering pipeline: retrieve, decide whether we know, generate, cite."""
import re
from dataclasses import dataclass
from typing import AsyncIterator
from uuid import UUID

from psycopg_pool import AsyncConnectionPool

from .config import Settings
from .embeddings import Embedder, EmbeddingError
from .llm import LLM, NOT_FOUND, LLMError, PromptParts, Usage
from .retrieval import Source, assistant_exists, search

REFUSAL_EN = "I couldn't find this in the documents, so I can't answer it reliably. Please contact the team directly."
REFUSAL_BN = "এই তথ্য ডকুমেন্টগুলোতে খুঁজে পাইনি, তাই নির্ভরযোগ্য উত্তর দিতে পারছি না। অনুগ্রহ করে সরাসরি আমাদের টিমের সাথে যোগাযোগ করুন।"
_BENGALI = re.compile(r"[ঀ-৿]")


_CITATION = re.compile(r"\[\d{1,2}\]")


def _is_refusal(text: str) -> bool:
    """The model said NOT_FOUND, possibly after stray citation marks, or said nothing but marks."""
    plain = _CITATION.sub("", text).strip()
    return plain == "" or plain.startswith(NOT_FOUND) or (NOT_FOUND in plain and len(plain.replace(NOT_FOUND, "").strip()) < 10)


def refusal_for(question: str) -> str:
    return REFUSAL_BN if _BENGALI.search(question) else REFUSAL_EN


@dataclass
class ChatRequest:
    workspace_id: UUID
    assistant_id: UUID
    question: str
    history: list[tuple[str, str]]
    system_prompt: str = ""


_FOLLOWUP = re.compile(r"^\s*(and|also|then|or|what about|how about|what if|আর|এবং|তাহলে|আরও|ওটা|সেটা)\b", re.IGNORECASE)


def is_followup(question: str) -> bool:
    return len(question.split()) <= 4 or bool(_FOLLOWUP.match(question))


def retrieval_query(question: str, history: list[tuple[str, str]]) -> str:
    """A follow-up such as "and abroad?" means little on its own, so the previous question is added to the search.
    A complete question is searched as written: mixing in earlier context would let an unrelated question
    borrow an earlier topic and look answerable."""
    if is_followup(question):
        for role, content in reversed(history):
            if role == "user":
                return f"{content} {question}"
    return question


def cited_numbers(text: str, valid: set[int]) -> list[int]:
    seen: list[int] = []
    for m in re.finditer(r"\[(\d{1,2})\]", text):
        n = int(m.group(1))
        if n in valid and n not in seen:
            seen.append(n)
    return seen


def fit_to_budget(sources: list[Source], max_chars: int) -> list[Source]:
    """Best-ranked sources first, stopping before the prompt outgrows the model's context window (the first one is always kept)."""
    kept, used = [], 0
    for s in sources:
        if kept and used + len(s.content) > max_chars:
            break
        kept.append(s)
        used += len(s.content)
    return kept


def public_source(s: Source) -> dict:
    snippet = s.content if len(s.content) <= 300 else s.content[:297] + "..."
    return {"n": s.n, "documentId": s.document_id, "filename": s.filename, "page": s.page, "score": round(s.score, 4), "snippet": snippet}


class Rag:
    def __init__(self, settings: Settings, pool: AsyncConnectionPool, embedder: Embedder, llm: LLM):
        self.s, self.pool, self.embedder, self.llm = settings, pool, embedder, llm
        self.trace: list[str] | None = None  # evaluation sets this to a list to see the raw model replies

    async def events(self, req: ChatRequest) -> AsyncIterator[tuple[str, dict]]:
        """Yields ("meta" | "token" | "done" | "error", data). Exactly one terminal event: done or error."""
        try:
            if not await assistant_exists(self.pool, req.workspace_id, req.assistant_id):
                yield "error", {"code": "assistant_not_found", "message": "Assistant not found"}
                return

            vec = await self.embedder.embed(retrieval_query(req.question, req.history))
            found = await search(self.pool, req.workspace_id, req.assistant_id, vec, self.s.top_k)
            relevant = fit_to_budget([s for s in found if s.score >= self.s.min_score], self.s.max_context_chars)
            top_score = found[0].score if found else None

            if not relevant:  # no model call at all: cheaper, and it cannot make something up
                yield "meta", {"sources": []}
                yield "token", {"text": refusal_for(req.question)}
                yield "done", {"answered": False, "citations": [], "topScore": top_score, "usage": {"promptTokens": 0, "completionTokens": 0}}
                return

            yield "meta", {"sources": [public_source(s) for s in relevant]}
            # Models sometimes put citation marks before the sentinel ("[1] [2] NOT_FOUND"): look past them.
            plain = lambda t: _CITATION.sub("", t).strip()
            history = req.history[-self.s.max_history_turns * 2 :]

            for attempt in range(2):
                parts = PromptParts(req.system_prompt, history, relevant, req.question, retry=attempt == 1)
                buffered, full, usage, decided, suppress = "", "", Usage(), False, False
                async for piece in self.llm.stream(parts):
                    if isinstance(piece, Usage):
                        usage = piece
                        continue
                    full += piece
                    if decided:
                        if not suppress:  # after a NOT_FOUND nothing more may reach the user, not even a stray "[1]"
                            yield "token", {"text": piece}
                        continue
                    buffered += piece
                    # hold back the first characters: the model may be saying NOT_FOUND, which must not reach the user
                    if len(plain(buffered)) >= len(NOT_FOUND) or not NOT_FOUND.startswith(plain(buffered)):
                        decided = True
                        suppress = plain(buffered).startswith(NOT_FOUND)
                        if not suppress:
                            yield "token", {"text": buffered}
                if self.trace is not None:
                    self.trace.append(full)
                # A reply of only "[1]" (no words) is a stumble, not a refusal: nothing has been shown yet, ask once more.
                if attempt == 0 and plain(full) == "":
                    continue
                break

            if _is_refusal(full):
                yield "token", {"text": refusal_for(req.question)}
                yield "done", {"answered": False, "citations": [], "topScore": top_score, "usage": _usage(usage)}
                return
            if not decided and buffered:  # very short answer that never reached the hold-back length
                yield "token", {"text": buffered}

            yield "done", {
                "answered": True,
                "citations": cited_numbers(full, {s.n for s in relevant}),
                "topScore": top_score,
                "usage": _usage(usage),
            }
        except EmbeddingError as e:
            yield "error", {"code": "embedding_unavailable", "message": str(e)}
        except LLMError as e:
            yield "error", {"code": "model_unavailable", "message": str(e)}

    async def answer(self, req: ChatRequest) -> dict:
        """Non-streaming form (used by the evaluation)."""
        text, meta, done = "", {"sources": []}, {}
        async for kind, data in self.events(req):
            if kind == "meta":
                meta = data
            elif kind == "token":
                text += data["text"]
            elif kind == "done":
                done = data
            elif kind == "error":
                raise RuntimeError(f"{data['code']}: {data['message']}")
        return {"answer": text, "sources": meta["sources"], **done}


def _usage(u: Usage) -> dict:
    return {"promptTokens": u.prompt_tokens, "completionTokens": u.completion_tokens}
