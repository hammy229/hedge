"""The baseline Hedge has to beat: an LLM agent that acts on its own stated confidence.

The agent sees a new ticket and the same earlier issues the app retrieves for it (the top
candidates from the project's latest 1,000 issues), says whether the ticket duplicates
one of them, and says how sure it is. Its stated probability that the ticket is new is
its confidence for the clear action. Two ways an agent could use that number:

- take it at its word: clear when it says it is at least 1 - alpha sure, and
- the best threshold in hindsight, picked on the test answers themselves. No deployed
  agent could do this, so it is an upper bound on what its confidence can give.

Duplicates are about 2% of test tickets, so a plain random sample would hold too few of
them to say anything. The sample keeps every test duplicate and a random share of the new
tickets, and each new ticket carries the weight that puts the mix back to the real rates.
Hedge's gate is scored on exactly the same tickets with the same weights.
"""

from __future__ import annotations

import json
import math
import sys
import threading
import urllib.request
from collections.abc import Callable, Iterable, Sequence
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

SYSTEM = (
    "You triage new Jira issues. Decide whether the new issue reports the same problem as one of "
    "the earlier issues filed in the same project, and say how sure you are."
)
ASK = (
    'Reply with JSON only: {"duplicate_of": <the number of the earlier issue it duplicates, or null '
    'if it is a new problem>, "confidence": <0 to 100, how likely your answer is right>}'
)
CLIP = 600


def _clip(text: str, n: int) -> str:
    text = " ".join(text.split())
    return text if len(text) <= n else text[:n] + "..."


def build_prompt(ticket: str, candidates: Sequence[str], clip: int = CLIP) -> list[dict]:
    """Chat messages for one ticket. Texts are the retrieval texts, with answer text and
    issue keys already stripped, so the model cannot read the answer off a "duplicate of"
    note."""
    earlier = "\n".join(f"[{n}] {_clip(c, clip)}" for n, c in enumerate(candidates, start=1)) or "(none)"
    user = f"New issue:\n{_clip(ticket, 2 * clip)}\n\nEarlier issues:\n{earlier}\n\n{ASK}"
    return [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]


def _number(v) -> float | None:
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        x = float(v)
    elif isinstance(v, str):
        try:
            x = float(v.strip().rstrip("%"))
        except ValueError:
            return None
    else:
        return None
    return x if math.isfinite(x) else None


def parse_answer(text: str, n_candidates: int) -> tuple[int | None, float] | None:
    """(candidate number or None for new, confidence in [0, 1]), or None if unreadable.

    The prompt asks for 0 to 100, but a value up to 1 is read as a probability, since
    small models often answer 0.8. That makes "1" mean 100%, a known ambiguity. The first
    JSON object in the reply that has "duplicate_of" is used, so prose or code fences
    around it are fine. NaN and infinity are unreadable.
    """
    obj = _first_object(text)
    if obj is None:
        return None
    conf = _number(obj.get("confidence"))
    if conf is None or conf < 0:
        return None
    conf = min(conf / 100 if conf > 1 else conf, 1.0)
    dup = obj["duplicate_of"]
    if dup is None:
        return None, conf
    n = _number(dup)
    if n is None or n != int(n) or not 1 <= n <= n_candidates:
        return None
    return int(n), conf


def _first_object(text: str) -> dict | None:
    decoder = json.JSONDecoder()
    start = text.find("{")
    while start != -1:
        try:
            obj, _ = decoder.raw_decode(text, start)
        except json.JSONDecodeError:
            obj = None
        if isinstance(obj, dict) and "duplicate_of" in obj:
            return obj
        start = text.find("{", start + 1)
    return None


def stated_new(answer) -> float:
    """The agent's stated probability that the ticket is new. Unreadable means 0, so an
    agent that cannot answer is never trusted to clear. When it names a duplicate, the
    rest of its confidence is taken as the chance the ticket is new."""
    if answer is None:
        return 0.0
    dup, conf = answer
    return conf if dup is None else 1.0 - conf


def openai_client(url: str, model: str = "local", max_tokens: int = 60, timeout: float = 120) -> Callable:
    """A chat call against an OpenAI-compatible server (llama-server, vLLM), temperature 0."""

    def call(messages: list[dict]) -> str:
        body = json.dumps({
            "model": model,
            "messages": messages,
            "temperature": 0,
            "max_tokens": max_tokens,
            "response_format": {"type": "json_object"},
        }).encode()
        req = urllib.request.Request(
            url.rstrip("/") + "/v1/chat/completions", data=body, headers={"Content-Type": "application/json"}
        )
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read())["choices"][0]["message"]["content"]

    return call


def ask_all(
    tasks: Iterable[tuple[str, list[dict], int]], client: Callable, out: Path, workers: int = 2, max_failures: int = 5
) -> int:
    """Ask the model about every (id, messages, n_candidates) not yet in ``out``.

    One JSON line per ticket, appended as answers arrive, so a stopped run picks up where
    it left off. A line cut short by a crash is ignored and its ticket asked again. A call
    that fails is reported and left for the next run instead of stopping this one; after
    ``max_failures`` in a row (a dead server) the rest is skipped. Returns how many were
    answered.
    """
    done = {r["id"] for r in read_answers(out)}
    todo = [t for t in tasks if t[0] not in done]
    if out.exists() and out.stat().st_size and not out.read_bytes().endswith(b"\n"):
        with out.open("a") as f:
            f.write("\n")
    lock = threading.Lock()
    state = {"answered": 0, "failed_in_row": 0}

    def one(task):
        tid, messages, n = task
        if state["failed_in_row"] >= max_failures:
            return
        try:
            reply = client(messages)
        except Exception as e:  # noqa: BLE001 - any failed call is retried next run
            with lock:
                state["failed_in_row"] += 1
            print(f"{tid}: {type(e).__name__}: {e}", file=sys.stderr)
            return
        rec = {"id": tid, "reply": reply, "candidates": n, "answer": parse_answer(reply, n)}
        with lock, out.open("a") as f:
            f.write(json.dumps(rec) + "\n")
            state["answered"] += 1
            state["failed_in_row"] = 0

    with ThreadPoolExecutor(max_workers=workers) as pool:
        list(pool.map(one, todo))
    return state["answered"]


def answer_of(rec: dict):
    """A record's parsed answer, re-reading the reply when the stored one is unreadable
    (older records lack the candidate count and were parsed by an older reader)."""
    a = rec.get("answer")
    if a is not None:
        return (a[0], float(a[1]))
    return parse_answer(rec.get("reply", ""), rec.get("candidates", SHOW))


def read_answers(path: Path) -> list[dict]:
    """The complete lines of an answers file (a line cut short by a crash is skipped)."""
    if not path.exists():
        return []
    out = []
    for line in path.read_text().splitlines():
        try:
            rec = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(rec, dict) and "id" in rec:
            out.append(rec)
    return out


def stratified_sample(rows: Sequence[dict], n_new: int, seed: int = 0) -> tuple[list[dict], list[float]]:
    """Every row with a duplicate, plus ``n_new`` of the rest at random, with weights that
    restore the real mix: 1 for duplicates, (all new rows / sampled new rows) for new ones."""
    dups = [r for r in rows if r["has_answer"]]
    new = [r for r in rows if not r["has_answer"]]
    if n_new > len(new):
        raise ValueError(f"asked for {n_new} new tickets, have {len(new)}")
    rng = np.random.default_rng(seed)
    picked = [new[i] for i in sorted(rng.choice(len(new), size=n_new, replace=False).tolist())]
    w = len(new) / n_new if n_new else 0.0
    return dups + picked, [1.0] * len(dups) + [w] * len(picked)


def weighted_risk_coverage(scores, wrong, weights) -> tuple[np.ndarray, np.ndarray]:
    """Weighted coverage and error when acting at each distinct score, best first.

    One point per distinct score: tickets with equal scores are acted on together, since
    no threshold can take some of them. A stated confidence comes in a few round values,
    so splitting its ties would let it pick thresholds nobody could set.
    """
    s, w, wt = (np.asarray(x, dtype=float) for x in (scores, wrong, weights))
    if not (s.shape == w.shape == wt.shape) or s.ndim != 1 or s.size == 0:
        raise ValueError("scores, wrong and weights must be non-empty 1-D arrays of the same length")
    order = np.argsort(-s, kind="stable")
    ss = s[order]
    ends = np.flatnonzero(np.append(ss[1:] != ss[:-1], True))  # last row of each score
    cw = np.cumsum(wt[order])[ends]
    return cw / cw[-1], np.cumsum((w * wt)[order])[ends] / cw


def weighted_aurc(scores, wrong, weights) -> float:
    """Area under the weighted risk-coverage curve, integrated over coverage.

    Each ticket in a group of tied scores counts the group's mean error, which is the
    expected curve when the tie is broken at random.
    """
    s, w, wt = (np.asarray(x, dtype=float) for x in (scores, wrong, weights))
    weighted_risk_coverage(s, w, wt)  # same input checks
    order = np.argsort(-s, kind="stable")
    s, w, wt = s[order], w[order], wt[order]
    _, group = np.unique(-s, return_inverse=True)
    mean = np.bincount(group, w * wt) / np.bincount(group, wt)
    cw = np.cumsum(wt)
    risk = np.cumsum(mean[group] * wt) / cw
    return float(np.sum(risk * wt) / cw[-1])


def act_at(scores, wrong, weights, threshold: float) -> dict:
    """Weighted share acted on and error among them when acting at ``score >= threshold``."""
    s, w, wt = (np.asarray(x, dtype=float) for x in (scores, wrong, weights))
    act = s >= threshold - 1e-12
    acted = float(wt[act].sum())
    return {
        "coverage": acted / float(wt.sum()),
        "error": float((w * wt)[act].sum() / acted) if acted else float("nan"),
        "acted": int(act.sum()),
    }


def hindsight_coverage(scores, wrong, weights, alpha: float) -> float:
    """Largest weighted coverage whose error is at most alpha, picked on these answers."""
    cov, risk = weighted_risk_coverage(scores, wrong, weights)
    ok = risk <= alpha + 1e-12  # only at distinct-score boundaries
    return float(cov[ok].max()) if ok.any() else 0.0


def read_policy(path: Path) -> dict:
    """The JSON inside app/src/policy.js (``export default {...};``)."""
    text = Path(path).read_text()
    body = text[text.index("export default") + len("export default"):].strip().rstrip(";")
    return json.loads(body)


ALPHAS = (0.02, 0.025, 0.03)
SHOW = 5  # earlier issues shown to the model


def population(rows: Sequence[dict], min_window: int, exclude: Iterable[str] = ("Mojang",)) -> list[dict]:
    """Test tickets Hedge could act on: outside the excluded Jiras and with a full enough
    window. Below the minimum window Hedge always asks, so comparing there says nothing."""
    skip = set(exclude)
    return [r for r in rows if r["split"] == "test" and r["jira"] not in skip and r["window"] >= min_window]


def summarize(
    rows: Sequence[dict], weights, llm_new, policy: dict, alphas=ALPHAS, n_boot: int = 1000, seed: int = 0,
    named: Sequence[int | None] | None = None,
) -> dict:
    """Hedge's certified gate against the agent's stated confidence on the same tickets."""
    from .metrics import cluster_bootstrap_ci
    from .report import baseline_scores, gate_scores

    clear = policy["clear"]
    wt = np.asarray(weights, dtype=float)
    wrong = np.array([float(r["has_answer"]) for r in rows])
    scores = {
        "hedge": gate_scores(clear, rows),
        "llm": np.asarray(llm_new, dtype=float),
        "bm25": baseline_scores("clear", rows),
    }
    projects = [r["project"] for r in rows]

    def ci(fn):
        return cluster_bootstrap_ci(fn, projects, n_boot=n_boot, seed=seed)

    def sub(x, idx):
        return x[idx]

    out: dict = {
        "tickets": len(rows),
        "duplicates": int(wrong.sum()),
        "weighted_tickets": float(wt.sum()),
        "duplicate_rate": float((wrong * wt).sum() / wt.sum()),
        "aurc": {
            name: ci(lambda i, s=s: weighted_aurc(sub(s, i), sub(wrong, i), sub(wt, i))) for name, s in scores.items()
        },
        "budgets": [],
    }
    by_alpha = {b["alpha"]: b for b in clear.get("budgets", [])}
    for alpha in alphas:
        row: dict = {"alpha": alpha}
        b = by_alpha.get(alpha)
        if b and b.get("calibrated") and b.get("threshold") is not None:
            t = b["threshold"]
            row["hedge"] = {
                k: ci(lambda i, k=k: act_at(sub(scores["hedge"], i), sub(wrong, i), sub(wt, i), t)[k])
                for k in ("coverage", "error")
            }
        else:
            row["hedge"] = None
        word = 1 - alpha
        row["llm_at_its_word"] = {
            k: ci(lambda i, k=k: act_at(sub(scores["llm"], i), sub(wrong, i), sub(wt, i), word)[k])
            for k in ("coverage", "error")
        }
        row["hindsight"] = {
            name: hindsight_coverage(s, wrong, wt, alpha) for name, s in scores.items()
        }
        out["budgets"].append(row)
    stated = scores["llm"]
    out["llm_says_new"] = float(wt[stated >= 0.5].sum() / wt.sum())
    new = wrong == 0
    # Read as a link call: an agent that links when it names an earlier issue and is at
    # least 1 - alpha sure. Every link on a new ticket is wrong.
    out["llm_links_new_ticket"] = {
        str(alpha): float(wt[new & (stated <= alpha + 1e-12)].sum() / wt[new].sum()) if new.any() else float("nan")
        for alpha in alphas
    }
    if named is not None:
        # Linking at its word: link to the named earlier issue when at least 1 - alpha sure.
        # Right only when that issue is the top-ranked correct answer (row "rank"), so a
        # pick of a second correct answer counts as wrong: slightly unfair to the agent.
        right_pick = np.array([n is not None and r.get("rank") == n for r, n in zip(rows, named)], dtype=float)
        link_score = np.array([0.0 if n is None else 1.0 - p for n, p in zip(named, stated)])
        out["llm_links_at_its_word"] = {
            str(alpha): {
                k: ci(lambda i, k=k: act_at(sub(link_score, i), 1 - sub(right_pick, i), sub(wt, i), 1 - alpha)[k])
                for k in ("coverage", "error")
            }
            for alpha in alphas
        }
    out["llm_says_new_on_duplicates"] = float((stated[wrong == 1] >= 0.5).mean()) if wrong.any() else float("nan")
    return out


def _pct(x) -> str:
    return "n/a" if x is None or not np.isfinite(x) else f"{100 * x:.1f}%"


def _ci(t) -> str:
    return f"{_pct(t[0])} [{_pct(t[1])}, {_pct(t[2])}]"


def render(s: dict) -> str:
    lines = [
        "| Budget | Hedge clears | Hedge error | Agent at its word clears | Agent error | Best in hindsight: Hedge / agent / BM25 |",
        "|---|---|---|---|---|---|",
    ]
    for b in s["budgets"]:
        h, a, hs = b["hedge"], b["llm_at_its_word"], b["hindsight"]
        lines.append(
            f"| {_pct(b['alpha'])} | {_ci(h['coverage']) if h else 'not certified'} | {_ci(h['error']) if h else 'n/a'} "
            f"| {_ci(a['coverage'])} | {_ci(a['error'])} | {_pct(hs['hedge'])} / {_pct(hs['llm'])} / {_pct(hs['bm25'])} |"
        )
    a = s["aurc"]
    lines += [
        "",
        f"AURC (lower is better): Hedge {a['hedge'][0]:.4f} [{a['hedge'][1]:.4f}, {a['hedge'][2]:.4f}], "
        f"agent {a['llm'][0]:.4f} [{a['llm'][1]:.4f}, {a['llm'][2]:.4f}], "
        f"BM25 top score {a['bm25'][0]:.4f} [{a['bm25'][1]:.4f}, {a['bm25'][2]:.4f}].",
        f"{s['tickets']} tickets asked ({s['duplicates']} duplicates), weighted back to "
        f"{s['weighted_tickets']:.0f} with {_pct(s['duplicate_rate'])} duplicates. The agent called "
        f"{_pct(s['llm_says_new_on_duplicates'])} of the duplicates new; "
        f"{s.get('unreadable', 0)} replies were unreadable and count as asking. Of the new tickets it "
        f"named an earlier issue as the duplicate, at least 97% sure, for "
        f"{_pct(s.get('llm_links_new_ticket', {}).get('0.03'))}.",
    ]
    links = s.get("llm_links_at_its_word")
    if links:
        lines += ["", "If the agent linked whenever it named an earlier issue and was sure enough:"]
        lines += [f"- {_pct(float(a))} budget: links {_ci(v['coverage'])} of tickets, wrong {_ci(v['error'])} of the time"
                  for a, v in links.items()]
    return "\n".join(lines) + "\n"


def baseline_module(result: dict, model: str) -> str:
    """app/src/baseline.js for a summary: point estimates and intervals the app shows."""
    def pair(x):
        def clean(v):
            return [None if not math.isfinite(t) else t for t in v]

        return None if x is None else {"coverage": clean(x["coverage"]), "error": clean(x["error"])}

    data = {
        "measured": True,
        "model": model,
        "tickets": result["tickets"],
        "duplicates": result["duplicates"],
        "agentCalledDuplicatesNew": result["llm_says_new_on_duplicates"],
        "unreadable": result.get("unreadable", 0),
        "rows": [{"alpha": b["alpha"], "hedge": pair(b["hedge"]), "agent": pair(b["llm_at_its_word"]),
                  "agentLinks": pair(result.get("llm_links_at_its_word", {}).get(str(b["alpha"])))}
                 for b in result["budgets"]],
    }
    body = json.dumps(data, indent=2, allow_nan=False)
    return f"// Generated by ml/hedge/llm.py. Do not edit by hand.\nexport default {body};\n"


def check_answers(picked: Sequence[dict], answers: Sequence[dict]) -> dict[str, dict]:
    """Answers by id, refusing a file that does not match the sample exactly.

    The weights belong to the whole sample: scoring part of it with them, or answers from a
    different draw (another seed, ``--new`` or minimum window), would misstate the mix.
    """
    by_id = {r["id"]: r for r in answers}
    want = {r["id"] for r in picked}
    missing, extra = want - set(by_id), set(by_id) - want
    if missing or extra:
        raise SystemExit(
            f"answers do not match the sample: {len(missing)} sampled tickets unanswered, "
            f"{len(extra)} answers for tickets outside it. Finish `ask` with the same arguments."
        )
    return by_id


def main(argv: list[str] | None = None) -> int:
    import argparse
    import sys

    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("ask", help="ask the model about the sampled test tickets")
    a.add_argument("corpus", type=Path)
    a.add_argument("rows", type=Path)
    a.add_argument("--policy", type=Path, default=Path("../app/src/policy.js"))
    a.add_argument("--out", type=Path, required=True, help="answers, one JSON line per ticket")
    a.add_argument("--url", default="http://127.0.0.1:8089")
    a.add_argument("--model", default="local")
    a.add_argument("--new", type=int, default=1200, help="new (non-duplicate) tickets to sample")
    a.add_argument("--seed", type=int, default=0)
    a.add_argument("--workers", type=int, default=2)
    s = sub.add_parser("summary", help="compare Hedge and the agent on the answered tickets")
    s.add_argument("rows", type=Path)
    s.add_argument("answers", type=Path)
    s.add_argument("--policy", type=Path, default=Path("../app/src/policy.js"))
    s.add_argument("--new", type=int, default=1200)
    s.add_argument("--seed", type=int, default=0)
    s.add_argument("--out", type=Path, required=True, help="summary JSON; a .md table is written beside it")
    s.add_argument("--js", type=Path, default=None, help="also write the app's baseline.js here")
    s.add_argument("--model-name", default="an LLM", help="how the app names the model")
    args = ap.parse_args(argv)

    policy = read_policy(args.policy)
    with args.rows.open() as f:
        rows = [json.loads(line) for line in f if line.strip()]
    picked, weights = stratified_sample(population(rows, policy["clear"].get("minWindow", 0)), args.new, args.seed)

    if args.cmd == "ask":
        from .corpus import Corpus
        from .window import SUMMARY_WEIGHT, TokenIndex, group_starts, retrieve

        corpus = Corpus.load(args.corpus)
        index = TokenIndex.build(corpus.text, summary_weight=SUMMARY_WEIGHT)
        starts = group_starts(corpus.group)
        at = {k: i for i, k in enumerate(corpus.ids.tolist())}

        def tasks():
            for r in picked:
                i = at[r["id"]]
                cands = retrieve(corpus, index, i, starts).rows[:SHOW].tolist()
                yield r["id"], build_prompt(corpus.text[i], [corpus.text[j] for j in cands]), len(cands)

        n = ask_all(list(tasks()), openai_client(args.url, args.model), args.out, args.workers)
        print(f"asked {n} of {len(picked)}", file=sys.stderr)
        return 0

    answers = check_answers(picked, read_answers(args.answers))
    stated = [stated_new(answer_of(answers[r["id"]])) for r in picked]
    named = [(a[0] if (a := answer_of(answers[r["id"]])) is not None else None) for r in picked]
    result = summarize(picked, weights, stated, policy, named=named)
    result["unreadable"] = sum(answer_of(answers[r["id"]]) is None for r in picked)
    args.out.write_text(json.dumps(result, indent=2) + "\n")
    if args.js is not None:
        args.js.write_text(baseline_module(result, args.model_name))
    table = render(result)
    args.out.with_suffix(".md").write_text(table)
    print(table)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
