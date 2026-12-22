"""Whether the retriever can read a ticket at all, and what asking about the rest costs.

BM25 here indexes ASCII words, because the public Jiras are in English. A ticket written in
Japanese or Russian has no such words: it matches nothing, looks unlike every earlier issue,
and the clear gate calls it new with near certainty, even when it repeats one word for word.
The app therefore asks about a ticket when fewer than half of its letters are ones the
retriever reads (app/src/text.js ``readable``; fixtures/readable.json holds the cases both
sides check).

This command counts the calibration and test tickets that rule asks about, and certifies the
installed policy's thresholds again with those tickets counted as asked:

    python -m hedge.readable ../data/corpus.pkl ../data/rows-v2-fresh.jsonl --policy ../app/src/policy.js
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Iterable, Sequence
from pathlib import Path

from .bm25 import TOKEN
from .calibrate import build_policy

MIN_SHARE = 0.5


def readable(text: str) -> bool:
    """True when the text has a word BM25 indexes and at least half its letters are A to Z."""
    if TOKEN.search(text.lower()) is None:
        return False
    letters = [c for c in text if c.isalpha()]
    return sum(c.isascii() for c in letters) >= MIN_SHARE * len(letters)


def as_asked(rows: Iterable[dict], unreadable: set[str]) -> list[dict]:
    """Rows as the rule sees them. A ticket with no window is one the policy asks about, so
    an unreadable ticket's window becomes 0 (train rows only fit the model and stay)."""
    return [{**r, "window": 0} if r["split"] != "train" and r["id"] in unreadable else r for r in rows]


def count(rows: Sequence[dict], unreadable: set[str]) -> dict:
    out = {}
    for split in ("calibration", "test"):
        part = [r for r in rows if r["split"] == split]
        asked = [r for r in part if r["id"] in unreadable]
        out[split] = {"tickets": len(part), "unreadable": len(asked), "duplicates": sum(bool(r["has_answer"]) for r in asked)}
    return out


def read_policies(path: str | Path) -> dict:
    """The JSON object inside the generated policy module."""
    text = Path(path).read_text(encoding="utf-8")
    return json.loads(text[text.index("{") : text.rindex("}") + 1])


def main(argv: Sequence[str] | None = None) -> None:
    from .corpus import Corpus

    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("corpus")
    p.add_argument("rows")
    p.add_argument("--policy", required=True, help="the installed policy module")
    p.add_argument("--exclude-jira", default="Mojang")
    args = p.parse_args(argv)

    skip = set(args.exclude_jira.split(","))
    with open(args.rows, encoding="utf-8") as f:
        rows = [r for line in f if (r := json.loads(line))["jira"] not in skip]
    wanted = {r["id"] for r in rows if r["split"] != "train"}
    corpus = Corpus.load(args.corpus)
    unreadable = {k for k, text in zip(corpus.ids, corpus.text) if k in wanted and not readable(text)}
    print(json.dumps(count(rows, unreadable), indent=2))

    installed = read_policies(args.policy)["clear"]
    budgets = [b["alpha"] for b in installed["budgets"]]
    fit = [r for r in as_asked(rows, unreadable) if r["split"] in ("train", "calibration")]
    again = build_policy(
        fit, installed["alpha"], installed["delta"], installed["retriever"],
        action="clear", budgets=budgets, min_window=installed["minWindow"],
    )
    for old, new in zip(installed["budgets"], again["budgets"], strict=True):
        print(f"{old['alpha']:.1%} budget: installed {old['threshold']}, with the rule {new['threshold']}")


if __name__ == "__main__":
    main()
