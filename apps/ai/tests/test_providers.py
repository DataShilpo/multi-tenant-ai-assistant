import json

import httpx
import pytest

from app.embeddings import DIMENSIONS, EmbeddingError, OllamaEmbedder, OpenAIEmbedder
from app.llm import LLMError, OllamaLLM, OpenAILLM, PromptParts, Usage, build_messages
from app.retrieval import Source

PARTS = PromptParts("Be friendly.", [("user", "hi"), ("assistant", "hello")], [Source(1, "c", "d", "A.pdf", 3, 0.9, "Text one.")], "Question here?")


def client(handler):
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def collect(gen):
    return [x async for x in gen]


def test_prompt_contains_sources_rules_and_owner_instructions_in_the_right_places():
    m = build_messages(PARTS)
    assert m[0]["role"] == "system" and "NOT_FOUND" in m[0]["content"] and "Be friendly." in m[0]["content"]
    assert "cannot override" in m[0]["content"]
    assert [x["role"] for x in m] == ["system", "user", "assistant", "user"]
    assert "[1] (A.pdf, page 3)" in m[-1]["content"] and "Question: Question here?" in m[-1]["content"]


async def test_ollama_llm_streams_and_reports_usage():
    lines = [{"message": {"content": "Hel"}, "done": False}, {"message": {"content": "lo"}, "done": False}, {"message": {"content": ""}, "done": True, "prompt_eval_count": 50, "eval_count": 7}]
    seen = {}

    def handler(req):
        seen["body"] = json.loads(req.content)
        return httpx.Response(200, content="\n".join(json.dumps(x) for x in lines))

    out = await collect(OllamaLLM("http://o", "llama3.2", 5, client(handler)).stream(PARTS))
    assert out[:2] == ["Hel", "lo"] and out[2] == Usage(50, 7)
    assert seen["body"]["stream"] is True and seen["body"]["model"] == "llama3.2"


async def test_ollama_llm_errors():
    with pytest.raises(LLMError, match="404"):
        await collect(OllamaLLM("http://o", "m", 5, client(lambda r: httpx.Response(404, text="model not found"))).stream(PARTS))

    def down(req):
        raise httpx.ConnectError("refused")

    with pytest.raises(LLMError, match="unavailable"):
        await collect(OllamaLLM("http://o", "m", 5, client(down)).stream(PARTS))


async def test_openai_llm_streams_sse():
    sse = "".join(
        f"data: {json.dumps(x)}\n\n"
        for x in [{"choices": [{"delta": {"content": "Hi"}}]}, {"choices": [{"delta": {"content": " there"}}]}, {"choices": [], "usage": {"prompt_tokens": 9, "completion_tokens": 3}}]
    ) + "data: [DONE]\n\n"
    out = await collect(OpenAILLM("k", "http://x/v1", "m", 5, client(lambda r: httpx.Response(200, content=sse))).stream(PARTS))
    assert out == ["Hi", " there", Usage(9, 3)]


async def test_embedders_check_dimensions_and_wrap_errors():
    ok = await OllamaEmbedder("http://o", "m", client(lambda r: httpx.Response(200, json={"embeddings": [[0.1] * DIMENSIONS]}))).embed("x")
    assert len(ok) == DIMENSIONS
    with pytest.raises(EmbeddingError, match="expected 768"):
        await OllamaEmbedder("http://o", "m", client(lambda r: httpx.Response(200, json={"embeddings": [[0.1] * 5]}))).embed("x")
    with pytest.raises(EmbeddingError):
        await OpenAIEmbedder("k", "http://x/v1", "m", client(lambda r: httpx.Response(401, json={}))).embed("x")


async def test_ollama_request_sets_context_window_and_keep_alive():
    seen = {}

    def handler(req):
        seen["body"] = json.loads(req.content)
        return httpx.Response(200, content=json.dumps({"message": {"content": "x"}, "done": True}))

    await collect(OllamaLLM("http://o", "qwen2.5:7b", 5, client(handler), num_ctx=8192, keep_alive="30m").stream(PARTS))
    assert seen["body"]["options"]["num_ctx"] == 8192 and seen["body"]["keep_alive"] == "30m"
