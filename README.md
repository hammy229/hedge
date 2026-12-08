# Hedge

**A Jira triage agent that only acts when it can prove it stays inside the error rate you set, and asks a person about everything else.**

[![CI](https://github.com/hammy229/hedge/actions/workflows/ci.yml/badge.svg)](https://github.com/hammy229/hedge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Hackathon: Atlassian Codegeist 2026](https://img.shields.io/badge/hackathon-Atlassian%20Codegeist%202026-orange.svg)](https://codegeist2026.devpost.com/)

> **Hackathon project:** built for [Atlassian Codegeist 2026](https://codegeist2026.devpost.com/), Software Teams category, as a Forge app for Jira.

**Live demo: [hedge-delta.vercel.app](https://hedge-delta.vercel.app/#demo)**, with a reel of the demo page running.

**Links:** [Live demo](https://hedge-delta.vercel.app) · [The problem](docs/problem.md) · [Plan](docs/PLAN.md) · [Results](docs/results.md) · [Data](docs/data.md) · [Design decisions](docs/adr/) · [arhamdoshi.dev](https://arhamdoshi.dev) · [linkedin.com/in/arhamdoshi](https://linkedin.com/in/arhamdoshi)

> Status: in progress for Atlassian Codegeist 2026 (due Dec 22, 2026). The certified 3% clear
> policy ships in the app, with an issue panel, an admin error-budget dial, a decision log,
> an opt-in trigger that labels new issues with Hedge's call, right-or-wrong verdicts that
> pause Hedge when they show it is over budget, a project queue page, a dashboard gadget, and a Rovo agent.
> It runs on a Forge development install, and a production build has an install link. Judges' steps are in [docs/TESTING.md](docs/TESTING.md).
> See [docs/PLAN.md](docs/PLAN.md).

## See it

![150 real Jira issues replayed through Hedge at a 3% budget: blue cleared, ochre sent to a person, red the duplicates it cleared by mistake](docs/img/demo-hero.png)

Each square is one of 150 public Jira issues, filed in order and run through the gate the Jira app
ships. At a 3% budget Hedge clears 118, sends 32 to a person, and gets 3 wrong (red). The first 30
always go to a person, since a project that small has too little history to compare against.

<table>
<tr>
<td width="36%"><img src="docs/img/demo-panel.png" alt="Hedge's issue panel on DEMO-50: cleared as a new report at a 3% budget, the reason, the closest earlier issues, and the known answer showing it was really a duplicate"></td>
<td>

**The panel, word for word.** The call, the budget it was certified under, why, and the closest
earlier issues. The demo also shows the dataset's known answer, so this one is a visible miss:
DEMO-50 was cleared, but it duplicates DEMO-44.

**It stops itself.** Every right or wrong verdict is a bet against the budget. Here 200 simulated
calls with 15% wrong paused Hedge after 23 verdicts, 4 of them wrong, and from then on it asks about every ticket
until an admin resumes it.

</td>
</tr>
</table>

![The pause test after simulated verdicts at 15% wrong: evidence 22 against a limit of 20, paused after 23 verdicts](docs/img/demo-pause.png)

Try all of it in the [live demo](https://hedge-delta.vercel.app), or locally with `cd app && npm run preview`.

## Results

Only numbers this repo produces. Real-data rows come from [docs/results.md](docs/results.md):
20,000 test tickets from the latest time window, 95% intervals that resample whole projects.

| Claim | Measured | How it is checked |
|---|---|---|
| It acts on more than an agent's own stated confidence, inside budget | a local Qwen3-4B, asked about the same test tickets, clears 27.5% [23.4, 32.0] of them when it says it is at least 97% sure (0.8% duplicates); Hedge at 3% clears 82.2% [77.9, 86.3] (1.7%). When it was that sure a ticket was a duplicate and named the earlier issue, it was wrong 95.9% [94.3, 97.2] of the time. As a ranking its confidence ties the others (AURC 0.0126 against 0.0116 for the gate and 0.0117 for BM25), so the gain is the guarantee, not the ranking. One small local model, not a hosted one | `python -m hedge.llm`, [ADR 12](docs/adr/0012-measure-an-agent-on-its-own-stated-confidence.md) |
| An admin can move the budget without breaking the guarantee | every dial row is certified at the full delta, valid for all rows at once ([ADR 7](docs/adr/0007-one-delta-for-every-dial-budget.md)); clear acts on 42.5% of calibration tickets at 2%, 65.4% at 2.5%, 82.5% at 3%, 96.5% at 3.5%. Only 1 of 400 synthetic calibration draws had any of five budgets certify a threshold above its budget (allowed: 10%) | `python -m hedge.calibrate --budgets`, `ml/tests/test_risk.py` |
| Clearing new tickets from duplicate review is safe at a 3% budget | without Mojang, 79.5% [74.1, 83.8] of test tickets cleared with 1.8% [1.3, 2.3] of them duplicates; certified on a fresh calibration draw, checked on the later test window. This policy ships in the app | `python -m hedge.report --min-window 30`, [results](docs/results.md) |
| It beats clearing everything, modestly | clearing every ticket is wrong 2.1% [1.6, 2.8] of the time, so a low error rate alone proves little. At 2% Hedge asks about 58.5% of tickets and those hold 77.4% [69.4, 83.1] of the duplicates (1.32x asking at random); at 2.5%, 36.8% and 55.1% [46.0, 61.1] (1.50x); at 3%, 20.5% and 33.2% [27.1, 39.7] (1.62x). At 5% it is no better than clearing everything | `python -m hedge.report --min-window 30 --alphas 0.02,0.025,0.03,0.035,0.05`, [results](docs/results.md#against-clearing-every-ticket) |
| It stops itself when people's verdicts show it is over budget | checked after every verdict, 2.1% of 1,000 simulated sites running exactly at 3% were paused (allowed: 5%), and all sites at 15% were. At 6% it caught 41.7% within 200 verdicts | `app/test/evidence.test.js`, [ADR 9](docs/adr/0009-pause-on-evidence-that-survives-repeated-checks.md) |
| A new project with little history is never acted on | below 30 earlier issues both gates ask. Before this rule, a ten-ticket project had a restated ticket cleared as new; the rule cost 0.8 points of test coverage with the v1 retriever (80.4% to 79.6%) and is certified with the policy | [ADR 8](docs/adr/0008-ask-below-a-minimum-window.md), `app/test/triage.test.js` |
| Context features make the gate beat the raw score | with every Jira, clear AURC 0.066 [0.023, 0.124] for the gate against 0.133 for the top BM25 score; window size, summary overlap and match age lifted certified coverage at 3% from 36.9% to 57.8% without Mojang | same report, [ADR 6](docs/adr/0006-window-aware-gate-features.md) |
| On real sample data, the misses are visible | 150 public Jira Software Server issues seeded into an empty project: at 3% Hedge clears 118, asks about 32, and clears 3 of the 5 known duplicates by mistake (2.5% of its clears); at 2% it clears 105 and catches one of those three | `app/test/seed.test.js`, [results](docs/results.md) |
| Late labels barely move it | on test tickets filed 180+ days before the dump, clear error 1.6% [1.1, 2.1] against 1.4% on all | `--mature-days 180` |
| Unseen projects are the open risk | on held-out projects, test error 2.5% [1.8, 3.2], 2.1% [1.2, 2.9] and 1.4% [0.7, 2.2] in three draws: under 3% at the point, over it at the upper end once | `--holdout-projects 0.25` |
| Auto-linking duplicates with BM25 signals is not safe | no threshold certified at any budget up to 10%, with or without Mojang; linking the top candidate is right for 2.8% of test tickets | same report |
| One ticket per cluster certified the wrong quantity | on calibration, duplicates are 15.1% of tickets but 8.2% of clusters; the old test certified 5% and 10% budgets that the test window broke (6.9%, 15.4% error). The per-cluster bound falsely certifies 1.3% of synthetic draws where the old test did 83.7% | `tests/test_risk.py`, [ADR 5](docs/adr/0005-per-ticket-risk-under-clustering.md) |
| BM25 over the project's last 1,000 issues, the corpus the app can read | recall@1 37.5%, recall@10 54.4%, MRR 0.428 on test tickets with a duplicate (without Mojang); 72.1% of answers fall inside the window | `python -m hedge.rows`, [ADR 4](docs/adr/0004-calibrate-on-the-scores-the-app-computes.md) |
| Counting the summary three times finds more duplicates | picked on training tickets only: hit@1 41.3% to 45.0% (without Mojang), 48.9% to 51.0% (Mojang). On test, recall@1 33.9% to 37.5% and the 2% budget now certifies (41.5% of test tickets cleared, 1.2% error) | `python -m hedge.sweep`, [ADR 11](docs/adr/0011-count-the-summary-three-times.md) |
| The Forge retriever scores exactly like the Python one | 11 of 11 shared cases agree to 1e-9 on texts, scores, top candidates, features and copy detection, including Unicode and emoji cuts | `fixtures/bm25.json`, read by both test suites |
| The selective risk guarantee holds | 0 of 400 calibration draws certified a threshold with true error above 10% (allowed: 10% of draws) | `ml/tests/test_risk.py`, synthetic tickets with a known error curve |
| It still acts on a useful share | 28.6% of tickets certified at a 10% budget, where the best possible is 40% | same test file, 5,000 synthetic tickets |
| Conformal risk control is tight | mean marginal risk 0.0495 against a 0.05 target over 400 draws | same test file |
| Correlated tickets break the naive test | false certification 24.8% (clusters of 10) and 38.3% (clusters of 20) against 10% allowed | same test file, [ADR 2](docs/adr/0002-certify-one-ticket-per-cluster.md) |
| The Forge gate scores exactly like the Python model | 50 of 50 tickets match to 1e-12 | `ml/tests/test_gate.py` runs `app/src/gate.js` under Node |
| The Forge app computes the same features as training | 13 of 13 shared cases agree to 1e-12, including Unicode whitespace edge cases | `fixtures/features.json`, read by both test suites |
| The real dataset streams without a database | 2,686,223 issues and 271,185 Duplicate pairs in 261 s from the 5.8 GB zip | `python -m hedge.extract`, counts in [docs/data.md](docs/data.md) |

## Try it

Open the [live demo](https://hedge-delta.vercel.app), or run it locally. No Atlassian account needed. The preview replays the 150 sample issues through the same
triage, gate, policy and panel wording the Jira app ships, and shows the dataset's known
answer next to each call, so the misses are visible.

```bash
cd app && npm install && npm run preview   # http://localhost:5173
```

## Why it matters

Across 16 public Jiras, 259,682 of 2.7 million issues were filed again after the original was
already in the tracker. By then the original was a median 68 days old, and 24% were over a year
old, so the person triaging cannot remember it and has to search. Leaving out Mojang's game
tracker it is still 72,403 issues, 3.2%. In Atlassian's own Jira the originals are a median
167 days old. Measured by `python -m hedge.problem`, details in [docs/problem.md](docs/problem.md).

Teams switch off AI triage after one confident wrong action, like a real bug closed as a
duplicate, because that one mistake costs more than the time the bot saved. Today's agents
decide when to act using their own stated confidence, and nobody publishes how often that
confidence is wrong.

Hedge turns that into a setting. An admin picks an error budget, say 3%. Hedge acts only on
tickets where a calibrated statistical test shows the error rate among its actions stays under
3%, and hands every other ticket to a person with the reason.

## How it works

1. For a new ticket, BM25 searches the 1,000 most recent earlier issues of its project, the
   same corpus offline and inside Forge (a fine-tuned embedding model replaces it in week 2).
2. Two small gate models turn signals such as the top match score, the gap to the second match
   and its entropy into the probability that each action is right: **link** the ticket to the
   top match, or **clear** it as a new report.
3. On a held-out calibration window, Learn then Test picks, per action, the lowest threshold
   whose error among acted tickets is certified under the budget (alpha) with probability
   1 - delta, counting errors per duplicate cluster.
4. A later test window checks that the certified error held under drift.
5. Inside Forge, each gate compares the ticket's score to its threshold. Below both, with
   both above, or with any missing signal or unreadable window, the ticket goes to a person.
   Before acting it also searches older issues for a copy of the ticket, since copies were left
   out of calibration ([ADR 10](docs/adr/0010-check-older-issues-for-copies-before-acting.md)).
6. The same gate is exposed through `rovo:mcp` and a Rovo agent, so external agents such as
   Claude Desktop and Rovo chat go through it too. They only report the call.
7. If an admin turns it on, a trigger triages each new issue as it is filed and labels it
   `hedge-cleared` or `hedge-ask`. A likely duplicate goes to `hedge-ask` too: the app can
   see issues the reporter cannot, so neither a link nor a label may hint at one. People
   mark calls right or wrong in the panel, and the admin page compares the share marked
   wrong with the budget.
   A wrong call goes back to the `hedge-ask` queue. A queued ticket is answered from its
   panel or from the project's Hedge queue page, which shows the closest earlier issues and
   writes the duplicate link as the person who picks one. A dashboard gadget lists a project's
   oldest waiting tickets and says whether Hedge is clearing or asking right now.
8. Every verdict is tested against the budget. When the evidence is strong enough, Hedge
   pauses that action everywhere until an admin resumes it. An admin can limit the verdicts
   that count toward a pause to project admins ([ADR 13](docs/adr/0013-let-admins-limit-who-can-pause.md)).

| Choice | Why |
|---|---|
| Certify selective risk P(wrong given act), not overall error | "At most 3% of what the bot does is wrong" is the promise an admin actually wants |
| Bonferroni over a fixed grid, not fixed sequence testing | Fixed sequence certified nothing in testing, see [ADR 1](docs/adr/0001-bonferroni-over-fixed-sequence.md) |
| Count errors per duplicate cluster with a worst-case bound | Bursts of duplicates succeed or fail together ([ADR 2](docs/adr/0002-certify-one-ticket-per-cluster.md)), and testing one ticket per cluster measured the error over clusters instead of tickets ([ADR 5](docs/adr/0005-per-ticket-risk-under-clustering.md)) |
| Calibrate on the corpus the app can read | BM25 scores depend on their corpus, so a threshold certified on a dataset-wide index would not apply to the app's scores, see [ADR 4](docs/adr/0004-calibrate-on-the-scores-the-app-computes.md) |
| Separate gates for link and clear | Linking is right for under 3% of tickets and clearing for over 85%, so they need different evidence and different thresholds |
| Threshold grid at train score quantiles | The gate's probabilities bunch between 0.9 and 1.0, where an even grid has ten points; train data may shape the grid because only calibration must stay unseen |
| Read Jira through REST v2 | v2 returns descriptions as wiki-markup strings, the form the training data has |
| Key issues by Jira and key | 6,052 keys name unrelated issues in two Jiras, which merged their duplicate clusters |
| Label huge clusters by direct links only | Links between Mojang catch-all tickets chain into clusters of over 20,000 unrelated issues, see [ADR 3](docs/adr/0003-direct-links-in-huge-clusters.md) |
| Bind the policy to its retriever and feature schema | A threshold certified on one retriever's score scale means nothing on another's, so the gate asks on a mismatch |
| Read the mongodump archive directly | The dataset is one 5.8 GB archive that restores to about 60 GB; streaming it needs no MongoDB server and no spare disk |
| Fail closed | No policy, a malformed or mismatched policy, a missing feature or a bad score all mean "ask", never "act" |
| Small trained models, not a fine-tuned LLM | Forge's hosted LLMs cannot be fine-tuned, and small models run inside Forge without a server |
| Cluster bootstrap by project | Tickets in one project are correlated, so resampling tickets would give intervals that are too narrow |
| Strip issue keys and "duplicate of" text from inputs | Public Jira text often names the answer, which inflates duplicate-detection scores |

## Tech stack

Python (NumPy, SciPy, pytest) for training and calibration; JavaScript on Atlassian Forge (`@forge/api`, `rovo:mcp`) for the app; GitHub Actions CI.

## Getting started

Calibration library and tests:

```bash
cd ml
python3 -m venv ../.venv && ../.venv/bin/pip install -e '.[test]'
../.venv/bin/pytest -q
```

Forge app (needs Node 22 or 24 and an [Atlassian API token](https://id.atlassian.com/manage/api-tokens)):

```bash
npm install -g @forge/cli
forge login
forge site provision        # free 90-day dev site with Jira, Confluence and Rovo
cd app && npm install
forge register              # then put the printed app id in manifest.yml
forge deploy && forge install --demo-site
```

An existing install needs `forge install --upgrade` after a deploy that adds a scope (the
issue panel and dial added `storage:app`), or storage calls fail and the dial cannot save.
Judges' steps on a fresh site are in [docs/TESTING.md](docs/TESTING.md).

To reach the tools from an external MCP client, turn on "Expose tools via external MCP
endpoint" for the app under Atlassian Administration, Apps, Sites, Connected apps. Then add
`https://mcp.atlassian.com/forge/<appId>` to the client.

## Project structure

```
hedge/
├── app/                    Forge app
│   ├── manifest.yml        modules, the agent, the MCP tools and the issue trigger
│   ├── src/gate.js         fail-closed act-or-ask decision
│   ├── src/features.js     gate features (shared definitions with ml/)
│   ├── src/text.js         answer-text stripping and the description cut, as in ml/
│   ├── src/bm25.js         the window retriever, bm25-recent1000-title3-v2
│   ├── src/window.js       reads a project's latest 1,000 earlier issues from Jira search
│   ├── src/copies.js       looks for older copies of a ticket before acting
│   ├── src/whatif.js       what each budget would do on the logged tickets
│   ├── src/triage.js       link and clear gates for one ticket
│   ├── src/policy.js       calibrated policies per action, written by ml/ (link is not certified)
│   ├── src/index.js        tool handlers: triage-issue, explain-policy, list-queue
│   ├── src/queue.js        the tickets of a project that wait for a person
│   ├── src/frontend/       issue panel, project queue page, dashboard gadget and admin page (UI Kit)
│   └── test/               node:test suite
├── fixtures/features.json  feature cases shared by the Python and JavaScript tests
├── fixtures/bm25.json      retrieval cases shared by both, written by hedge.contract
├── ml/                     training and calibration
│   ├── hedge/archive.py    streams issues out of the mongodump archive
│   ├── hedge/extract.py    one pass from the zip to slim issue records and dataset counts
│   ├── hedge/dupes.py      duplicate clusters and time-ordered labels
│   ├── hedge/corpus.py     time-sorted corpus with row-index labels and a copy flag
│   ├── hedge/window.py     BM25 over the project's latest 1,000 earlier issues
│   ├── hedge/rows.py       temporal splits and sampled tickets to gate rows
│   ├── hedge/report.py     certify on calibration, check on the test window
│   ├── hedge/problem.py    how often issues are filed again, and how old the original was
│   ├── hedge/contract.py   writes fixtures/bm25.json
│   ├── hedge/bm25.py       BM25 baseline retriever (excludes the query and later issues)
│   ├── hedge/splits.py     temporal and project-held-out splits, cluster and copy filters
│   ├── hedge/features.py   gate features (names shared with the Forge app)
│   ├── hedge/gate.py       logistic gate model and policy export
│   ├── hedge/calibrate.py  fit, certify, write app/src/policy.js
│   ├── hedge/risk.py       conformal risk control and Learn then Test thresholds
│   ├── hedge/evaluate.py   compares confidence methods, renders the results table
│   ├── hedge/metrics.py    risk-coverage, AURC, recall@k, MRR, cluster bootstrap CIs
│   ├── hedge/leakage.py    answer-text stripping and cross-split copy detection
│   └── tests/              pytest suite, including Monte Carlo guarantee checks
└── docs/
    ├── PLAN.md             dated plan with status
    ├── data.md             dataset counts and quality notes
    ├── problem.md          how often issues are filed again, measured
    ├── results.md          real-data results and how to reproduce them
    └── adr/                design decision records
```

## Testing

```bash
cd ml && ../.venv/bin/pytest -q     # includes Python to JavaScript parity checks
cd app && npm test
```

CI runs both suites on every push and pull request to main.

## Limitations and next steps

- Only the clear action is certified and installed; the app always asks before calling a
  ticket a duplicate.
- Duplicates are only 2.1% of test tickets, so the gate's gain over clearing everything is modest:
  1.6x better than asking at random at 3%, and nothing at 5%. Weighting the summary helped a
  little (ADR 11); a trained encoder is the next lever.
- The stated-confidence baseline is one small model run locally (Qwen3-4B). A hosted model may be
  better calibrated, and it may have seen these public issues in training.
- Auto-linking is not certified at any budget with BM25. It needs a better retriever (week 2)
  or should stay a suggestion for a person.
- Without Mojang the gate ranks tickets no better than the raw BM25 top score (AURC 0.012
  for both); its gain there is in certified coverage, and with Mojang it halves the AURC.
- Labels are Duplicate links as of the January 2022 dump, and recent tickets have had less
  time to be linked, so test error for the clear action is probably understated a little.
- The guarantee assumes calibration and new tickets are exchangeable, and treats duplicate
  clusters as independent. The test window checks the first under real drift.
- The bounds are conservative: Bonferroni over the grid, and a Chernoff bound that is a little
  looser than the exact binomial for single tickets.
- Mojang (15% duplicates, mostly of hubs outside any 1,000-issue window) is far harder than the
  other Jiras, so results are reported with and without it.
- Public Apache-style Jira data is not a typical company's Jira. Cross-project results will show
  how far it transfers.
- `rovo:mcp` and external MCP access are in Preview and may change before the deadline.

## License

MIT, see [LICENSE](LICENSE). Built by [Arham Doshi](https://arhamdoshi.dev).
