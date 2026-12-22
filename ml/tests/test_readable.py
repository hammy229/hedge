"""The rule for tickets the retriever cannot read, against the cases the app checks too."""

import json
from pathlib import Path

import pytest

from hedge.readable import as_asked, count, read_policies, readable

ROOT = Path(__file__).resolve().parents[2]
CASES = json.loads((ROOT / "fixtures" / "readable.json").read_text(encoding="utf-8"))["cases"]


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_shared_cases(case):
    assert readable(case["text"]) is case["readable"]


def rows():
    return [
        {"split": "train", "id": "a", "window": 100, "has_answer": False},
        {"split": "calibration", "id": "b", "window": 100, "has_answer": True},
        {"split": "calibration", "id": "c", "window": 100, "has_answer": False},
        {"split": "test", "id": "d", "window": 100, "has_answer": False},
    ]


def test_unreadable_tickets_count_as_asked_but_train_rows_stay():
    out = as_asked(rows(), {"a", "b"})
    assert [r["window"] for r in out] == [100, 0, 100, 100]


def test_the_input_rows_are_not_changed():
    before = rows()
    as_asked(before, {"b"})
    assert before == rows()


def test_count_reports_the_duplicates_among_unreadable_tickets():
    out = count(rows(), {"a", "b"})
    assert out["calibration"] == {"tickets": 2, "unreadable": 1, "duplicates": 1}
    assert out["test"] == {"tickets": 1, "unreadable": 0, "duplicates": 0}


def test_the_installed_policy_module_parses():
    assert read_policies(ROOT / "app" / "src" / "policy.js")["clear"]["minWindow"] == 30
