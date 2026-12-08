"""Measure the problem Hedge exists for: issues filed again after they were already reported.

A late report is an issue with a Duplicate link to an issue created before it. Someone
filed it while the answer already sat in the tracker, and someone else had to find that
answer by hand. For each late report this module measures how old its earliest linked
issue was by then, whether that issue lived in another project, and how many issues
had two or more later issues linked to them as duplicates.

Only direct links are used, never the transitive closure, so catch-all hub issues cannot
stretch the gaps (see ADR 3). Undated issues and links to issues outside the dump are
skipped.

    python -m hedge.problem ../data/issues.jsonl.gz --out ../data/problem.json
"""

from __future__ import annotations

import argparse
import gzip
import json
import sys
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from statistics import median

DAY = 86400.0
MONTH_DAYS = 30
YEAR_DAYS = 365


def _summary(issues: int, gaps: list[float], other: int, originals: Counter) -> dict:
    late = len(gaps)
    return {
        "issues": issues,
        "late_reports": late,
        "share": late / issues if issues else None,
        "median_gap_days": median(gaps) if gaps else None,
        "over_month": sum(g > MONTH_DAYS for g in gaps) / late if late else None,
        "over_year": sum(g > YEAR_DAYS for g in gaps) / late if late else None,
        "other_project": other / late if late else None,
        "originals_refiled_twice": sum(c >= 2 for c in originals.values()),
    }


def duplicate_burden(
    records: Iterable[Mapping],
    exclude_jiras: set[str] | frozenset[str] = frozenset(),
    by_jira: bool = False,
) -> dict:
    """Late duplicate reports and how old their originals were. See the module docstring."""
    created: dict[str, float] = {}
    meta: dict[str, tuple[str, str]] = {}
    linked: list[tuple[str, list[str]]] = []
    for r in records:
        if r["jira"] in exclude_jiras or r.get("created") is None:
            continue
        created[r["id"]] = float(r["created"])
        meta[r["id"]] = (r["jira"], r["project"])
        if r.get("duplicates"):
            linked.append((r["id"], list(r["duplicates"])))

    issues: Counter = Counter()
    for jira, _ in meta.values():
        issues["all"] += 1
        if by_jira:
            issues[jira] += 1
    gaps: dict[str, list[float]] = defaultdict(list)
    other: Counter = Counter()
    originals: dict[str, Counter] = defaultdict(Counter)

    for id_, dups in linked:
        t = created[id_]
        earlier = [(created[d], d) for d in dups if d in created and created[d] < t]
        if not earlier:
            continue
        t0, first = min(earlier)
        jira, project = meta[id_]
        for g in ("all", jira) if by_jira else ("all",):
            gaps[g].append((t - t0) / DAY)
            other[g] += meta[first][1] != project
            for _, d in earlier:
                originals[g][d] += 1

    out = _summary(issues["all"], gaps["all"], other["all"], originals["all"])
    if by_jira:
        jiras = sorted({j for j, _ in meta.values()})
        out["by_jira"] = {j: _summary(issues[j], gaps[j], other[j], originals[j]) for j in jiras}
    return out


def _read(path: Path) -> Iterable[dict]:
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            r = json.loads(line)
            yield {k: r.get(k) for k in ("id", "jira", "project", "created", "duplicates")}


def main(argv: Sequence[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("issues", type=Path, help="issues.jsonl.gz from hedge.extract")
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args(argv)

    records = list(_read(args.issues))
    report = {
        "all": duplicate_burden(records, by_jira=True),
        "without_mojang": duplicate_burden(records, exclude_jiras={"Mojang"}),
    }
    args.out.write_text(json.dumps(report, indent=2) + "\n")
    for name in ("all", "without_mojang"):
        s = report[name]
        if not s["late_reports"]:
            print(f"{name}: no late reports among {s['issues']:,} issues")
            continue
        print(
            f"{name}: {s['late_reports']:,} of {s['issues']:,} issues filed again ({s['share']:.1%}); "
            f"original median {s['median_gap_days']:.0f} days old, over a month {s['over_month']:.1%}, "
            f"over a year {s['over_year']:.1%}, other project {s['other_project']:.1%}, "
            f"originals filed again 2+ times {s['originals_refiled_twice']:,}"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
