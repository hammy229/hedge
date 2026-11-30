# ADR 12: Measure an agent on its own stated confidence

Date: Nov 30, 2026. Status: accepted.

## Problem

Hedge's claim is that a calibrated gate lets an agent act on more tickets than the agent's own
stated confidence does, without going over the budget. Until now the README said "not measured
yet" for that row, and the plan lists the comparison as something that is never cut.

## Decision

Ask a language model the question an agent would answer, on the tickets Hedge is tested on, and
score its stated confidence the way an agent would use it.

- The model sees the new ticket and the top 5 earlier issues the app retrieves for it (the same
  window, the same stripped text, so no "duplicate of" note gives the answer away). It replies
  with JSON: which earlier issue it duplicates, or none, and a confidence from 0 to 100. Its
  stated chance that the ticket is new is the confidence when it says none, and 1 minus the
  confidence when it names one.
- Model: Qwen3-4B-Instruct-2507, 4-bit, served locally with llama-server at temperature 0. It
  costs nothing to run, so every number can be reproduced on a laptop. It is a small model, not
  the agent a team would deploy; a hosted model is the next run (`--url` takes any
  OpenAI-compatible server).
- Tickets: the test window without Mojang, with at least 30 earlier issues (below that Hedge
  always asks, so there is nothing to compare). Duplicates are 2.2% of those, too few for a
  random sample, so the sample is every duplicate (283) plus 1,200 random new tickets, and each
  new ticket counts 10.7 times so the mix is the real one. Hedge's gate is scored on the same
  tickets with the same weights. Intervals resample projects.
- Three ways to use a confidence: Hedge's certified thresholds from the installed policy; the
  agent at its word (clear when it says it is at least 1 - alpha sure); and the best threshold in
  hindsight, picked on the test answers, an upper bound no deployed agent has. Tied confidences
  count as one threshold, since nobody can pick half of a tie.

```bash
cd ml
llama-server -hf unsloth/Qwen3-4B-Instruct-2507-GGUF:Q4_K_M --port 8089 -c 8192 -np 2 --temp 0
../.venv/bin/python -m hedge.llm ask ../data/corpus.pkl ../data/rows-v2-fresh.jsonl --out ../data/llm-qwen3-4b.jsonl
../.venv/bin/python -m hedge.llm summary ../data/rows-v2-fresh.jsonl ../data/llm-qwen3-4b.jsonl \
  --out ../data/llm-qwen3-4b-summary.json --js ../app/src/baseline.js \
  --model-name "Qwen3-4B-Instruct-2507 (4-bit, run locally)"
```

## Result

| Budget | Hedge clears | Hedge error | Agent at its word clears | Agent error |
|---|---|---|---|---|
| 2% | 43.2% [37.8, 49.2] | 1.1% [0.8, 1.6] | 27.5% [23.4, 32.0] | 0.8% [0.4, 1.4] |
| 2.5% | 66.4% [60.8, 72.3] | 1.5% [1.0, 1.9] | 27.5% [23.4, 32.0] | 0.8% [0.4, 1.4] |
| 3% | 82.2% [77.9, 86.3] | 1.7% [1.2, 2.3] | 27.5% [23.4, 32.0] | 0.8% [0.4, 1.4] |

- At its word, the agent stays inside every budget but clears 27.5% of tickets, where Hedge clears
  43.2% to 82.2%. Its confidences are round numbers, so the same tickets pass at 97% and 98%.
- It calls most tickets duplicates: only 36.8% get a better-than-even chance of being new, and it
  names an earlier issue, at least 97% sure, for 9.2% of the new tickets. If it linked on those
  calls, 95.9% [94.3, 97.2] of its links would be wrong (a link counts as right only when it names
  the top-ranked correct answer, slightly unfair to the agent). Hedge certified no link threshold,
  so it never links.
- It called 18.0% of the real duplicates new.
- As a ranking, its confidence is no better and no worse than the others: AURC 0.0126 [0.0078,
  0.0177] against 0.0116 for Hedge's gate and 0.0117 for the raw BM25 top score. The best
  threshold in hindsight at 2% would clear 90.5% (Hedge's gate 95.6%, BM25 93.4%); at 2.5% and
  3% clearing everything already fits, since duplicates are 2.2% here.

So the gain is not that the gate ranks tickets better. It is that a number a person can set is
turned into a threshold with a guarantee, where the agent's own number is either too cautious to
be useful (clearing) or confidently wrong (linking).

## Limits

- One small local model. A hosted model may be far better calibrated; the README says which
  model every number comes from, and the claim about "the agent's own confidence" is scoped to it.
- The hindsight column is in-sample and has no interval.
- One reply in 1,483 was unreadable and counts as asking.
- The model may have seen these public Apache issues in training, which would flatter it.
