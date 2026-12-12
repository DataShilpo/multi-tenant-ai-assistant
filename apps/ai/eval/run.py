"""Evaluate an assistant against a question set.

  python -m eval.run --workspace <id> --assistant <id> [--dataset eval/datasets/acme.yaml] [--k 3]

Uses the same code as the service (same retrieval, same threshold, same prompt) and whatever providers the
environment selects (EMBEDDING_PROVIDER, LLM_PROVIDER). Writes eval/reports/latest.md and latest.json.
Exits with code 1 if a target is missed, so it can gate a CI job.
"""
import argparse
import asyncio
import dataclasses
import json
import sys
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

import yaml

from app.config import Settings
from app.db import open_pool
from app.embeddings import create_embedder
from app.llm import create_llm
from app.rag import ChatRequest, Rag
from app.retrieval import search
from .metrics import CaseResult, contains_all, meets, missing, summarize

ROOT = Path(__file__).parent


async def run_case(rag: Rag, ws: UUID, assistant: UUID, case: dict, k: int) -> CaseResult:
    question = case["question"]
    # raw retrieval, before the relevance threshold, to judge the retriever on its own
    vec = await rag.embedder.embed(question)
    raw = await search(rag.pool, ws, assistant, vec, max(k, rag.s.top_k))
    rank = None
    if case["expect"] == "answer":
        for i, s in enumerate(raw, 1):
            if s.filename == case["file"] and s.page == case.get("page"):
                rank = i
                break
    rag.trace = []
    out = await rag.answer(ChatRequest(ws, assistant, question, []))
    trace, rag.trace = rag.trace, None

    problems: list[str] = []
    contained = cited = None
    if case["expect"] == "answer":
        text = out["answer"].lower()
        contained = out["answered"] and contains_all(text, case.get("must_contain", []))
        cited = bool(out["citations"]) if out["answered"] else None
        if rank is None or rank > k:
            problems.append(f"expected {case['file']} p.{case.get('page')} not in top {k}")
        if not out["answered"]:
            problems.append("refused although the answer is in the documents")
        elif not contained:
            problems.append("answer is missing: " + ", ".join(missing(text, case.get("must_contain", []))))
        elif not cited:
            problems.append("no citation")
    elif out["answered"]:
        problems.append("answered a question the documents cannot answer")

    return CaseResult(case["id"], question, case["expect"], out["answered"], out["answer"], rank, raw[0].score if raw else None, contained, cited, problems, trace)


def report_markdown(summary: dict, results: list[CaseResult], meta: dict, k: int) -> str:
    pct = lambda v: "n/a" if v is None else f"{v * 100:.0f}%"
    lines = [
        "# Evaluation report",
        "",
        f"Date: {meta['date']}  |  dataset: `{meta['dataset']}`  |  embeddings: `{meta['embeddings']}`  |  model: `{meta['llm']}`  |  threshold: {meta['min_score']}",
        "",
        "| Metric | Result | What it means |",
        "| --- | --- | --- |",
        f"| Retrieval hit@{k} | {pct(summary[f'hit_at_{k}'])} | the right page is among the top {k} chunks |",
        f"| MRR | {summary['mrr'] if summary['mrr'] is not None else 'n/a'} | how high the right page ranks (1.0 = always first) |",
        f"| Answer correct | {pct(summary['answer_correct'])} | answer contains the expected facts |",
        f"| False refusals | {pct(summary['false_refusal_rate'])} | said \"I don't know\" although the answer exists (lower is better) |",
        f"| Refusal accuracy | {pct(summary['refusal_accuracy'])} | correctly declined questions outside the documents |",
        f"| Citation rate | {pct(summary['citation_rate'])} | answers that cite a source |",
        "",
    ]
    hint = summary["threshold_hint"]
    if hint:
        lines += [
            "## Relevance threshold",
            "",
            f"Lowest top-score of answerable questions: **{hint['lowest_answerable_top_score']}**. Highest top-score of unanswerable ones: **{hint['highest_unanswerable_top_score']}**.",
            (f"They separate cleanly: `RAG_MIN_SCORE` around **{hint['suggested_min_score']}** would be ideal." if hint["separable"] else "They overlap, so no single threshold separates them; the retriever or the documents need work (or the model must decide)."),
            "",
        ]
    bad = [r for r in results if r.problems]
    lines += ["## Failures", ""] + ([f"- **{r.id}**: {'; '.join(r.problems)}" for r in bad] if bad else ["None."]) + ["", "## All cases", "", "| Case | Expected | Answered | Rank | Top score |", "| --- | --- | --- | --- | --- |"]
    for r in results:
        lines.append(f"| {r.id} | {r.expect} | {'yes' if r.answered else 'no'} | {r.rank or '-'} | {'-' if r.top_score is None else round(r.top_score, 3)} |")
    return "\n".join(lines) + "\n"


async def main(argv: list[str]) -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--workspace", required=True)
    p.add_argument("--assistant", required=True)
    p.add_argument("--dataset", default=str(ROOT / "datasets" / "acme.yaml"))
    p.add_argument("--k", type=int, default=3)
    p.add_argument("--model", help="chat model to test, e.g. qwen2.5:7b (overrides OLLAMA_CHAT_MODEL / OPENAI_CHAT_MODEL)")
    p.add_argument("--min-hit", type=float, default=0.85)
    p.add_argument("--min-refusal", type=float, default=0.85)
    p.add_argument("--min-answer", type=float, default=0.7)
    p.add_argument("--out", default=str(ROOT / "reports"))
    a = p.parse_args(argv)

    settings = Settings.load()
    if a.model:
        settings = dataclasses.replace(settings, ollama_chat_model=a.model, openai_chat_model=a.model)
    if not settings.database_url:
        print("DATABASE_URL is required", file=sys.stderr)
        return 2
    cases = yaml.safe_load(Path(a.dataset).read_text(encoding="utf-8"))["cases"]
    pool = await open_pool(settings.database_url, max_size=4)
    try:
        rag = Rag(settings, pool, create_embedder(settings), create_llm(settings))
        ws, assistant = UUID(a.workspace), UUID(a.assistant)
        results = []
        for case in cases:
            r = await run_case(rag, ws, assistant, case, a.k)
            print(f"{'ok  ' if not r.problems else 'FAIL'} {r.id}" + ("" if not r.problems else f"  <- {'; '.join(r.problems)}"))
            if r.problems:
                print("       model said: " + " ".join(r.answer.split())[:220])
                if r.raw:
                    print("       raw reply : " + " | ".join(" ".join(x.split())[:160] for x in r.raw))
            results.append(r)
    finally:
        await pool.close()

    summary = summarize(results, a.k)
    meta = {"date": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"), "dataset": Path(a.dataset).name, "embeddings": rag.embedder.name, "llm": f"{rag.llm.name}/{getattr(rag.llm, 'model', '')}".rstrip("/"), "min_score": settings.min_score}
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "latest.md").write_text(report_markdown(summary, results, meta, a.k), encoding="utf-8")
    (out / "latest.json").write_text(json.dumps({"meta": meta, "summary": summary, "results": [asdict(r) for r in results]}, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\n" + json.dumps(summary, indent=2))
    failed = meets(summary, a.k, a.min_hit, a.min_refusal, a.min_answer)
    if failed:
        print("\nTargets missed: " + "; ".join(failed), file=sys.stderr)
        return 1
    print(f"\nReport written to {out / 'latest.md'}")
    return 0


if __name__ == "__main__":
    from app.envfile import load_env_file

    load_env_file()
    from app.__main__ import selector_loop  # psycopg's async mode needs the selector loop on Windows

    sys.exit(asyncio.run(main(sys.argv[1:]), loop_factory=selector_loop))
