import pytest

from app.llm import NOT_FOUND, FakeLLM, Usage
from app.rag import REFUSAL_BN, REFUSAL_EN, ChatRequest, Rag, cited_numbers, retrieval_query
from app.embeddings import FakeEmbedder
from conftest import make_settings
from uuid import UUID


def req(t, q, history=None, prompt=""):
    return ChatRequest(UUID(t["workspace"]), UUID(t["assistant"]), q, history or [], prompt)


async def test_answers_from_the_right_page_and_cites_it(rag, tenant_a):
    r = await rag.answer(req(tenant_a, "when are refunds paid back to my card"))
    assert r["answered"] is True
    assert "five business days" in r["answer"]
    assert r["citations"] == [1]
    assert r["sources"][0]["filename"] == "Policies.pdf" and r["sources"][0]["page"] == 1


async def test_second_page_question(rag, tenant_a):
    r = await rag.answer(req(tenant_a, "where do orders ship from"))
    assert r["answered"] and "Dhaka" in r["answer"]
    assert r["sources"][0]["page"] == 2


async def test_says_it_does_not_know_and_never_calls_the_model(pool, tenant_a):
    class Boom(FakeLLM):
        async def stream(self, parts):
            raise AssertionError("the model must not be called when nothing relevant was found")
            yield

    r = await Rag(make_settings(), pool, FakeEmbedder(), Boom()).answer(req(tenant_a, "what is the capital of Peru"))
    assert r["answered"] is False
    assert r["answer"] == REFUSAL_EN
    assert r["sources"] == [] and r["citations"] == []


async def test_refusal_is_in_bengali_for_a_bengali_question(rag, tenant_a):
    r = await rag.answer(req(tenant_a, "পেরুর রাজধানী কোথায়"))
    assert r["answered"] is False and r["answer"] == REFUSAL_BN


async def test_model_saying_not_found_becomes_a_refusal_and_is_never_shown(pool, tenant_a):
    class Unsure(FakeLLM):
        async def stream(self, parts):
            for piece in ("NOT", "_FOUND"):
                yield piece
            yield Usage(10, 2)

    rag = Rag(make_settings(), pool, FakeEmbedder(), Unsure())
    events = [e async for e in rag.events(req(tenant_a, "refund days"))]
    shown = "".join(d["text"] for k, d in events if k == "token")
    assert NOT_FOUND not in shown and shown == REFUSAL_EN
    assert events[-1][1]["answered"] is False


async def test_a_short_real_answer_is_not_swallowed(pool, tenant_a):
    class Terse(FakeLLM):
        async def stream(self, parts):
            yield "Yes"

    rag = Rag(make_settings(), pool, FakeEmbedder(), Terse())
    r = await rag.answer(req(tenant_a, "refund days"))
    assert r["answer"] == "Yes" and r["answered"] is True


async def test_only_valid_citations_are_reported(pool, tenant_a):
    class Cites(FakeLLM):
        async def stream(self, parts):
            yield "Refunds take five days [1] and also [9] and [1]."

    r = await Rag(make_settings(), pool, FakeEmbedder(), Cites()).answer(req(tenant_a, "refund days"))
    assert r["citations"] == [1]


async def test_stream_event_order(rag, tenant_a):
    kinds = [k async for k, _ in rag.events(req(tenant_a, "how long do refunds take"))]
    assert kinds[0] == "meta" and kinds[-1] == "done" and "token" in kinds
    assert kinds.count("done") == 1


async def test_unknown_assistant_is_an_error(rag, tenant_a):
    bad = ChatRequest(UUID(tenant_a["workspace"]), UUID("00000000-0000-0000-0000-000000000000"), "hi", [])
    events = [e async for e in rag.events(bad)]
    assert events == [("error", {"code": "assistant_not_found", "message": "Assistant not found"})]


async def test_tenant_isolation_assistant_of_another_workspace(rag, tenant_a, tenant_b):
    # B's assistant id with A's workspace id: RLS hides it, so it does not exist
    mixed = ChatRequest(UUID(tenant_a["workspace"]), UUID(tenant_b["assistant"]), "secretword zebrafish pricing", [])
    events = [e async for e in rag.events(mixed)]
    assert events[0][0] == "error"


async def test_tenant_isolation_never_returns_other_tenants_text(rag, tenant_a, tenant_b):
    r = await rag.answer(req(tenant_a, "secretword zebrafish"))
    assert "zebrafish" not in r["answer"].lower()
    assert all("Secret.pdf" != s["filename"] for s in r["sources"])
    own = await rag.answer(req(tenant_b, "secretword zebrafish"))
    assert own["answered"] and "zebrafish" in own["answer"].lower()


async def test_failed_or_unready_documents_are_not_searched(rag, tenant_a):
    import psycopg
    from conftest import ADMIN_URL, seed_workspace

    t = seed_workspace({"Draft.pdf": ["Hidden draft says the warranty lasts ninety years."]})
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute("update documents set status = 'failed' where workspace_id = %s", (t["workspace"],))
    r = await rag.answer(req(t, "how long does the warranty last"))
    assert r["answered"] is False


def test_followup_query_uses_the_previous_question():
    h = [("user", "How long does shipping take?"), ("assistant", "Three days.")]
    assert retrieval_query("and abroad?", h) == "How long does shipping take? and abroad?"
    assert retrieval_query("What about international orders and customs fees?", h) == "How long does shipping take? What about international orders and customs fees?"
    assert retrieval_query("আর ঢাকার বাইরে কত দিন লাগবে", [("user", "ডেলিভারি কত দিন?", )]) == "ডেলিভারি কত দিন? আর ঢাকার বাইরে কত দিন লাগবে"


def test_a_complete_question_is_searched_alone():
    h = [("user", "How long does shipping take?")]
    q = "What is the capital of Peru?"
    assert retrieval_query(q, h) == q  # must not borrow the shipping topic


async def test_unrelated_question_after_a_real_one_is_still_refused(rag, tenant_a):
    h = [("user", "where do orders ship from"), ("assistant", "Dhaka [1]")]
    r = await rag.answer(ChatRequest(UUID(tenant_a["workspace"]), UUID(tenant_a["assistant"]), "What is the capital of Peru?", h))
    assert r["answered"] is False


def test_cited_numbers():
    assert cited_numbers("a [2] b [1] c [2] [7]", {1, 2, 3}) == [2, 1]


def test_prompt_tells_the_model_to_refuse_only_as_a_last_resort():
    from app.llm import PromptParts, build_messages
    from app.retrieval import Source

    msgs = build_messages(PromptParts("", [], [Source(1, "c", "d", "f.pdf", 1, 0.9, "text")], "q?"))
    assert "Only if NONE of the sources" in msgs[0]["content"]
    assert msgs[-1]["content"].rstrip().endswith("only if no source contains the answer.")


def test_sources_are_trimmed_to_the_context_budget_but_the_first_always_stays():
    from app.rag import fit_to_budget
    from app.retrieval import Source

    mk = lambda n, size: Source(n, "c", "d", "f.pdf", n, 0.9, "x" * size)
    assert [s.n for s in fit_to_budget([mk(1, 400), mk(2, 400), mk(3, 400)], 900)] == [1, 2]
    assert [s.n for s in fit_to_budget([mk(1, 5000)], 100)] == [1]
    assert fit_to_budget([], 100) == []


async def test_sentinel_after_stray_citation_marks_is_still_a_clean_refusal(pool, tenant_a):
    class Odd(FakeLLM):
        async def stream(self, parts):
            for piece in ["[1] ", "[2]", "NOT_", "FOUND"]:
                yield piece

    events = [e async for e in Rag(make_settings(), pool, FakeEmbedder(), Odd()).events(req(tenant_a, "refund days"))]
    text = "".join(d["text"] for k, d in events if k == "token")
    assert text == REFUSAL_EN  # no "[1] [2]" leaks in front of the refusal
    assert events[-1][1]["answered"] is False


async def test_only_citation_marks_and_no_words_is_a_refusal_not_an_answer(pool, tenant_a):
    class Marks(FakeLLM):
        async def stream(self, parts):
            yield "[1] [2] [3]"

    r = await Rag(make_settings(), pool, FakeEmbedder(), Marks()).answer(req(tenant_a, "refund days"))
    assert r["answered"] is False


async def test_citation_marks_after_a_not_found_never_reach_the_user(pool, tenant_a):
    class Cites(FakeLLM):
        async def stream(self, parts):
            for piece in ["NOT_FOUND", " [1]", " [2]"]:
                yield piece

    events = [e async for e in Rag(make_settings(), pool, FakeEmbedder(), Cites()).events(req(tenant_a, "refund days"))]
    assert "".join(d["text"] for k, d in events if k == "token") == REFUSAL_EN


async def test_a_reply_of_only_citation_marks_gets_one_more_try(pool, tenant_a):
    calls = []

    class Stumble(FakeLLM):
        async def stream(self, parts):
            calls.append(parts.retry)
            yield "[1]" if not parts.retry else "Refunds take five days [1]."

    r = await Rag(make_settings(), pool, FakeEmbedder(), Stumble()).answer(req(tenant_a, "refund days"))
    assert calls == [False, True]
    assert r["answered"] and r["answer"] == "Refunds take five days [1]." and r["citations"] == [1]


async def test_if_the_second_try_is_also_empty_it_is_a_refusal(pool, tenant_a):
    class Mute(FakeLLM):
        async def stream(self, parts):
            yield "[1] [2]"

    r = await Rag(make_settings(), pool, FakeEmbedder(), Mute()).answer(req(tenant_a, "refund days"))
    assert r["answered"] is False


async def test_a_good_first_answer_is_not_retried(pool, tenant_a):
    calls = []

    class Fine(FakeLLM):
        async def stream(self, parts):
            calls.append(parts.retry)
            yield "Five days [1]."

    await Rag(make_settings(), pool, FakeEmbedder(), Fine()).answer(req(tenant_a, "refund days"))
    assert calls == [False]


async def test_trace_records_the_raw_reply(pool, tenant_a):
    rag = Rag(make_settings(), pool, FakeEmbedder(), FakeLLM())
    rag.trace = []
    await rag.answer(req(tenant_a, "refund days"))
    assert len(rag.trace) == 1 and "[" in rag.trace[0]
