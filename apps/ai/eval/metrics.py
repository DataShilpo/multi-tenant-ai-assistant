import re
"""Pure scoring functions (no database, no model), so they are easy to test."""
from dataclasses import dataclass, field


def _norm(text: str) -> str:
    t = text.lower().replace("\u2013", "-").replace("\u2014", "-")
    t = re.sub(r"(\d+)\s*(?:-|to)\s*(\d+)", r"\1 to \2", t)  # "1-2 days" and "1 to 2 days" are the same fact
    t = t.replace("-", " ").replace(",", "")                       # "30-day" and "30 day"; "10,000" and "10000"
    return re.sub(r"\s+", " ", t)


def contains_all(text: str, phrases: list[str]) -> bool:
    n = _norm(text)
    return all(_norm(p) in n for p in phrases)


def missing(text: str, phrases: list[str]) -> list[str]:
    n = _norm(text)
    return [p for p in phrases if _norm(p) not in n]


@dataclass
class CaseResult:
    id: str
    question: str
    expect: str  # "answer" | "refuse"
    answered: bool
    answer: str
    rank: int | None  # 1-based rank of the expected file+page among the retrieved chunks, None if absent
    top_score: float | None
    contained: bool | None  # answerable cases: all must_contain phrases present
    cited: bool | None  # answerable and answered: at least one valid citation
    problems: list[str] = field(default_factory=list)
    raw: list[str] = field(default_factory=list)  # the model's own replies before any clean-up, for diagnosis


def summarize(results: list[CaseResult], k: int) -> dict:
    answerable = [r for r in results if r.expect == "answer"]
    refusable = [r for r in results if r.expect == "refuse"]

    def rate(n: int, d: int) -> float | None:
        return round(n / d, 4) if d else None

    hits = sum(1 for r in answerable if r.rank is not None and r.rank <= k)
    mrr = sum(1 / r.rank for r in answerable if r.rank) / len(answerable) if answerable else None
    answered_ok = [r for r in answerable if r.answered]
    ans_scores = [r.top_score for r in answerable if r.top_score is not None]
    ref_scores = [r.top_score for r in refusable if r.top_score is not None]

    return {
        "cases": len(results),
        "answerable": len(answerable),
        "unanswerable": len(refusable),
        f"hit_at_{k}": rate(hits, len(answerable)),
        "mrr": round(mrr, 4) if mrr is not None else None,
        "answer_correct": rate(sum(1 for r in answerable if r.contained), len(answerable)),
        "false_refusal_rate": rate(sum(1 for r in answerable if not r.answered), len(answerable)),
        "refusal_accuracy": rate(sum(1 for r in refusable if not r.answered), len(refusable)),
        "citation_rate": rate(sum(1 for r in answered_ok if r.cited), len(answered_ok)),
        "threshold_hint": threshold_hint(ans_scores, ref_scores),
    }


def threshold_hint(answerable_scores: list[float], unanswerable_scores: list[float]) -> dict | None:
    """Where RAG_MIN_SCORE could sit: between the lowest top-score of answerable questions and the highest of unanswerable ones."""
    if not answerable_scores or not unanswerable_scores:
        return None
    low, high = min(answerable_scores), max(unanswerable_scores)
    return {
        "lowest_answerable_top_score": round(low, 4),
        "highest_unanswerable_top_score": round(high, 4),
        "separable": low > high,
        "suggested_min_score": round((low + high) / 2, 4) if low > high else None,
    }


def meets(summary: dict, k: int, min_hit: float, min_refusal: float, min_answer: float) -> list[str]:
    """Returns the list of failed targets (empty = pass)."""
    failed = []
    checks = [(f"hit_at_{k}", min_hit), ("refusal_accuracy", min_refusal), ("answer_correct", min_answer)]
    for name, target in checks:
        value = summary.get(name)
        if value is not None and value < target:
            failed.append(f"{name} {value:.2f} < {target:.2f}")
    return failed
