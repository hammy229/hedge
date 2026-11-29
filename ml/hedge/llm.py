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
import re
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
        return float(v)
    if isinstance(v, str):
        try:
            return float(v.strip().rstrip("%"))
        except ValueError:
            return None
    return None


def parse_answer(text: str, n_candidates: int) -> tuple[int | None, float] | None:
    """(candidate number or None for new, confidence in [0, 1]), or None if unreadable.

    Confidence may come as 0-100 or 0-1; anything above 1 is read as a percentage.
    """
    m = re.search(r"\{.*?\}", text, re.S)
    if not m:
        return None
    try:
        obj = json.loads(m.group(0))
    except json.JSONDecodeError:
        return None
    if not isinstance(obj, dict) or "duplicate_of" not in obj:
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


def stated_new(answer) -> float:
    """The agent's stated probability that the ticket is new. Unreadable means 0, so an
    agent that cannot answer is never trusted to clear."""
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


def ask_all(tasks: Iterable[tuple[str, list[dict], int]], client: Callable, out: Path, workers: int = 2) -> int:
    """Ask the model about every (id, messages, n_candidates) not yet in ``out``.

    One JSON line per ticket, appended as answers arrive, so a stopped run picks up where
    it left off. Returns how many were asked.
    """
    done = set()
    if out.exists():
        done = {json.loads(line)["id"] for line in out.read_text().splitlines() if line.strip()}
    todo = [t for t in tasks if t[0] not in done]
    lock = threading.Lock()

    def one(task):
        tid, messages, n = task
        reply = client(messages)
        rec = {"id": tid, "reply": reply, "answer": parse_answer(reply, n)}
        with lock, out.open("a") as f:
            f.write(json.dumps(rec) + "\n")

    with ThreadPoolExecutor(max_workers=workers) as pool:
        list(pool.map(one, todo))
    return len(todo)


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
    """``hedge.metrics.risk_coverage_curve`` with a weight per ticket (same tie rule)."""
    s, w, wt = (np.asarray(x, dtype=float) for x in (scores, wrong, weights))
    if not (s.shape == w.shape == wt.shape) or s.ndim != 1 or s.size == 0:
        raise ValueError("scores, wrong and weights must be non-empty 1-D arrays of the same length")
    order = np.lexsort((-w, -s))
    cw = np.cumsum(wt[order])
    return cw / cw[-1], np.cumsum((w * wt)[order]) / cw


def weighted_aurc(scores, wrong, weights) -> float:
    """Area under the weighted risk-coverage curve, integrated over coverage."""
    cov, risk = weighted_risk_coverage(scores, wrong, weights)
    return float(np.sum(risk * np.diff(np.concatenate([[0.0], cov]))))


def act_at(scores, wrong, weights, threshold: float) -> dict:
    """Weighted share acted on and error among them when acting at ``score >= threshold``."""
    s, w, wt = (np.asarray(x, dtype=float) for x in (scores, wrong, weights))
    act = s >= threshold
    acted = float(wt[act].sum())
    return {
        "coverage": acted / float(wt.sum()),
        "error": float((w * wt)[act].sum() / acted) if acted else float("nan"),
        "acted": int(act.sum()),
    }


def hindsight_coverage(scores, wrong, weights, alpha: float) -> float:
    """Largest weighted coverage whose error is at most alpha, picked on these answers."""
    cov, risk = weighted_risk_coverage(scores, wrong, weights)
    ok = risk <= alpha + 1e-12
    return float(cov[ok].max()) if ok.any() else 0.0


def read_policy(path: Path) -> dict:
    """The JSON inside app/src/policy.js (``export default {...};``)."""
    text = Path(path).read_text()
    body = text[text.index("export default") + len("export default"):].strip().rstrip(";")
    return json.loads(body)
