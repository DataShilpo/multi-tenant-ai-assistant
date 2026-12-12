from uuid import UUID

import pytest

from eval.metrics import CaseResult, meets, summarize, threshold_hint
from eval.run import run_case


def result(id, expect, answered, rank=None, top=None, contained=None, cited=None):
    return CaseResult(id, "q", expect, answered, "a", rank, top, contained, cited)


def test_summary_numbers():
    rs = [
        result("a", "answer", True, rank=1, top=0.8, contained=True, cited=True),
        result("b", "answer", True, rank=3, top=0.6, contained=False, cited=True),
        result("c", "answer", False, rank=None, top=0.2, contained=False, cited=None),
        result("d", "refuse", False, top=0.1),
        result("e", "refuse", True, top=0.4),
    ]
    s = summarize(rs, k=3)
    assert s["hit_at_3"] == pytest.approx(2 / 3, abs=1e-3)
    assert s["mrr"] == pytest.approx((1 + 1 / 3 + 0) / 3, abs=1e-3)
    assert s["answer_correct"] == pytest.approx(1 / 3, abs=1e-3)
    assert s["false_refusal_rate"] == pytest.approx(1 / 3, abs=1e-3)
    assert s["refusal_accuracy"] == 0.5
    assert s["citation_rate"] == 1.0


def test_threshold_hint_separable_and_overlapping():
    assert threshold_hint([0.6, 0.5], [0.2, 0.3]) == {"lowest_answerable_top_score": 0.5, "highest_unanswerable_top_score": 0.3, "separable": True, "suggested_min_score": 0.4}
    assert threshold_hint([0.3], [0.5])["separable"] is False
    assert threshold_hint([], [0.5]) is None


def test_meets_lists_missed_targets():
    s = {"hit_at_3": 0.9, "refusal_accuracy": 0.5, "answer_correct": None}
    assert meets(s, 3, 0.85, 0.85, 0.7) == ["refusal_accuracy 0.50 < 0.85"]
    assert meets(s, 3, 0.85, 0.4, 0.7) == []


async def test_run_case_scores_an_answerable_and_an_unanswerable_question(rag, tenant_a):
    ws, a = UUID(tenant_a["workspace"]), UUID(tenant_a["assistant"])
    good = await run_case(rag, ws, a, {"id": "x", "question": "when are refunds paid back to my card", "expect": "answer", "file": "Policies.pdf", "page": 1, "must_contain": ["five business days"]}, 3)
    assert good.problems == [] and good.rank == 1 and good.contained and good.cited
    wrong_page = await run_case(rag, ws, a, {"id": "y", "question": "when are refunds paid back to my card", "expect": "answer", "file": "Policies.pdf", "page": 2, "must_contain": ["x"]}, 1)
    assert any("not in top" in p for p in wrong_page.problems)
    refuse = await run_case(rag, ws, a, {"id": "z", "question": "what is the capital of Peru", "expect": "refuse"}, 3)
    assert refuse.problems == [] and not refuse.answered
    leaked = await run_case(rag, ws, a, {"id": "w", "question": "when are refunds paid back to my card", "expect": "refuse"}, 3)
    assert "answered a question the documents cannot answer" in leaked.problems


def test_matching_ignores_formatting_differences():
    from eval.metrics import contains_all, missing

    assert contains_all("Returns are accepted within 30-day window.", ["30 day"])
    assert contains_all("It takes 1-2 days inside Dhaka.", ["1 to 2 day"])
    assert contains_all("Delivery takes 1 to 2 days.", ["1 to 2 day"])
    assert contains_all("Orders under 10,000 taka.", ["10000 taka"])
    assert not contains_all("Delivery takes 3 to 5 days.", ["1 to 2 day"])
    assert missing("120 taka", ["120 taka", "free"]) == ["free"]
