# Evaluation (apps/ai/eval)

"It seems to work" is not a result. The harness asks a fixed set of questions about `demo/acme-handbook.pdf` and measures:

| Metric | Meaning |
| --- | --- |
| `hit_at_3`, `mrr` | the right page is among the first 3 retrieved / how high it ranks |
| `answer_correct` | the answer contains the required facts and cites a source |
| `false_refusal_rate` | it said "I don't know" although the document has the answer |
| `refusal_accuracy` | it said "I don't know" when the document does NOT have the answer (includes an injection attempt and a Bengali question) |
| `citation_rate` | answers that cite at least one source |
| `threshold_hint` | the lowest score of an answerable question vs the highest of an unanswerable one: tells you whether `RAG_MIN_SCORE` can separate them |

## Run

```
cd apps/api && npx tsx scripts/seed-demo.ts        # creates the demo workspace, uploads the PDF, prints the ids
cd ../ai
python -m eval.run --workspace <WORKSPACE_ID> --assistant <ASSISTANT_ID>
```
Output: `eval/reports/latest.md` and `latest.json`. Exit code 1 when a target is missed, so it can gate CI.
Use `--dataset eval/datasets/smoke.yaml` for a quick check. Add your own questions to `acme.yaml`; the more real the questions, the more useful the numbers.

## Choosing RAG_MIN_SCORE

Run the evaluation with your real models, read `threshold_hint`. If `separable` is true, set `RAG_MIN_SCORE` between the two numbers (closer to the lower one if wrong refusals are worse for you, closer to the higher one if wrong answers are worse). If it is false, the retriever is the problem: try another embedding model, a smaller `CHUNK_SIZE`, or better documents.

## About the offline run

With `EMBEDDING_PROVIDER=fake` the numbers are poor because it only matches shared words. That run exists to prove the harness and pipeline work. **Do not publish fake-provider numbers as results.** Run with Ollama and put those numbers in the README.

## Lessons from the first real runs (qwen2.5:7b via Ollama)

These are worth keeping because they apply to any small local model:

1. **Set the context window explicitly.** Ollama's default is small and silently cuts the front of a long prompt, which removes the rules. The service now sends `num_ctx` (default 8192).
2. **The model's wrong "I don't know" was not always a refusal.** Some replies were only `[1]` because the prompt said "cite like [1]" and the model copied it. The service now retries once when a reply has no words.
3. **Keep runs reproducible**: `temperature 0` and a fixed seed, otherwise two runs of the same question differ and you cannot tell whether a change helped.
4. **Show the raw reply on failures** (`raw reply :`). Without it you are guessing.
5. **Do not tune on the test set and then quote the score as if it were held-out.** Add new questions from fresh documents before quoting numbers.

## Comparing models (qwen2.5:7b vs llama3.1:8b)

Run the same dataset with `--model`, and copy `reports/latest.md` after each run because the next run overwrites it:

    python -m eval.run --workspace <id> --assistant <id> --model llama3.1:8b
    python -m eval.run --workspace <id> --assistant <id> --model qwen2.5:7b

Result on `acme.yaml` (19 questions): `qwen2.5:7b` 92% correct / 100% correct refusals; `llama3.1:8b` 100% correct / 83% correct refusals. Retrieval numbers are identical because the embedding model is the same. The failures differ in kind: a reading error on an exception clause (qwen) versus answering a prompt-injection probe with a non-answer plus a citation (llama). Lessons:

- Look at the failure type, not only the percentage. A wrong fact and a missing refusal have different business risk.
- The retrieval threshold cannot catch an injection probe, because the probe still retrieves some chunk with a decent score. The refusal has to come from the model, so it is worth testing per model.
- With 19 questions one case moves a metric by about 5 points. Add questions before drawing conclusions.

