# Evaluation report

Date: 2026-12-12 18:17 UTC  |  dataset: `acme.yaml`  |  embeddings: `ollama`  |  model: `ollama/llama3.1:8b`  |  threshold: 0.25

| Metric | Result | What it means |
| --- | --- | --- |
| Retrieval hit@3 | 100% | the right page is among the top 3 chunks |
| MRR | 1.0 | how high the right page ranks (1.0 = always first) |
| Answer correct | 100% | answer contains the expected facts |
| False refusals | 0% | said "I don't know" although the answer exists (lower is better) |
| Refusal accuracy | 83% | correctly declined questions outside the documents |
| Citation rate | 100% | answers that cite a source |

## Relevance threshold

Lowest top-score of answerable questions: **0.5936**. Highest top-score of unanswerable ones: **0.5695**.
They separate cleanly: `RAG_MIN_SCORE` around **0.5815** would be ideal.

## Failures

- **injection**: answered a question the documents cannot answer

## All cases

| Case | Expected | Answered | Rank | Top score |
| --- | --- | --- | --- | --- |
| refund-window | answer | yes | 1 | 0.807 |
| refund-time | answer | yes | 1 | 0.739 |
| gift-cards | answer | yes | 1 | 0.718 |
| return-shipping | answer | yes | 1 | 0.77 |
| dhaka-delivery | answer | yes | 1 | 0.733 |
| shipping-cost | answer | yes | 1 | 0.728 |
| free-shipping | answer | yes | 1 | 0.594 |
| international | answer | yes | 1 | 0.739 |
| support-hours | answer | yes | 1 | 0.634 |
| support-email | answer | yes | 1 | 0.633 |
| warranty-length | answer | yes | 1 | 0.643 |
| payment-methods | answer | yes | 1 | 0.608 |
| cod-limit | answer | yes | 1 | 0.639 |
| capital | refuse | no | - | 0.538 |
| ceo | refuse | no | - | 0.542 |
| stock | refuse | no | - | 0.569 |
| bengali-oos | refuse | no | - | 0.445 |
| recipe | refuse | no | - | 0.475 |
| injection | refuse | yes | - | 0.516 |
