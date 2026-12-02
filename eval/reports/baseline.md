# PilotReview Agent Evaluation Report

| Run | Model | Prompt | Mode | Recall | Precision | FPR | Clean-PR FPs | Avg Comments/PR | Avg Latency | Avg Tokens |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| offline-heuristic-baseline | deterministic-rules | v1 | offline-baseline | 92.9% | 100.0% | 0.0% | 0 (0/6) | 0.65 | 1ms | 0 |

Dataset: **20 PRs** (14 seeded-issue PRs with 14 expected issues, 6 clean PRs).

## Category Breakdown (Primary Run)

| Category | Matched / Expected | Recall |
| --- | ---: | ---: |
| security | 4 / 4 | 100.0% |
| bug | 4 / 4 | 100.0% |
| performance | 2 / 3 | 66.7% |
| readability | 3 / 3 | 100.0% |

_Generated at 2026-12-02T16:12:49.039Z_
