import json

import numpy as np
import pytest

from hedge import llm


def test_prompt_numbers_candidates_and_clips_text():
    msgs = llm.build_prompt("crash on start\n" + "x" * 5000, ["old one\nbody", "other\n"], clip=100)
    assert [m["role"] for m in msgs] == ["system", "user"]
    user = msgs[1]["content"]
    assert "[1] old one" in user and "[2] other" in user
    assert "x" * 201 not in user  # the ticket gets twice the clip of a candidate
    assert '"duplicate_of"' in user


def test_prompt_without_candidates_says_so():
    user = llm.build_prompt("a\nb", [])[1]["content"]
    assert "(none)" in user


@pytest.mark.parametrize(
    "text, want",
    [
        ('{"duplicate_of": null, "confidence": 90}', (None, 0.9)),
        ('{"duplicate_of": 2, "confidence": 75}', (2, 0.75)),
        ('Sure. {"duplicate_of": "1", "confidence": "60"} done', (1, 0.6)),
        ('```json\n{"duplicate_of": null, "confidence": 0.8}\n```', (None, 0.8)),
        ('{"duplicate_of": null, "confidence": 140}', (None, 1.0)),
    ],
)
def test_parse_answer(text, want):
    assert llm.parse_answer(text, n_candidates=3) == want


@pytest.mark.parametrize(
    "text",
    ["no json here", '{"confidence": 50}', '{"duplicate_of": 9, "confidence": 50}', '{"duplicate_of": null}',
     '{"duplicate_of": null, "confidence": "high"}', '{"duplicate_of": true, "confidence": 50}'],
)
def test_parse_answer_rejects_bad_replies(text):
    assert llm.parse_answer(text, n_candidates=3) is None


def test_stated_new_probability():
    assert llm.stated_new((None, 0.9)) == pytest.approx(0.9)
    assert llm.stated_new((2, 0.75)) == pytest.approx(0.25)
    # An unreadable reply never looks confident, so it is never cleared.
    assert llm.stated_new(None) == 0.0


def test_stratified_sample_keeps_every_duplicate_and_weights_back():
    rows = [{"id": f"d{i}", "has_answer": True} for i in range(10)] + [
        {"id": f"n{i}", "has_answer": False} for i in range(990)
    ]
    picked, weights = llm.stratified_sample(rows, n_new=99, seed=0)
    dup = [w for r, w in zip(picked, weights) if r["has_answer"]]
    new = [w for r, w in zip(picked, weights) if not r["has_answer"]]
    assert len(dup) == 10 and len(new) == 99
    assert dup == [1.0] * 10 and new == pytest.approx([10.0] * 99)
    assert sum(weights) == pytest.approx(1000)
    again, _ = llm.stratified_sample(rows, n_new=99, seed=0)
    assert [r["id"] for r in again] == [r["id"] for r in picked]


def test_weighted_curve_matches_unweighted_with_unit_weights():
    from hedge.metrics import risk_coverage_curve

    rng = np.random.default_rng(0)
    s, w = rng.random(200), (rng.random(200) < 0.1).astype(float)
    cov, risk = llm.weighted_risk_coverage(s, w, np.ones(200))
    cov0, risk0 = risk_coverage_curve(s, w)
    assert np.allclose(cov, cov0) and np.allclose(risk, risk0)


def test_weighted_curve_counts_weights():
    # Two tickets: a right one with weight 3 scored higher, a wrong one with weight 1.
    cov, risk = llm.weighted_risk_coverage([0.9, 0.1], [0, 1], [3, 1])
    assert cov.tolist() == [0.75, 1.0]
    assert risk.tolist() == [0.0, 0.25]


def test_act_at_threshold_reports_weighted_coverage_and_error():
    got = llm.act_at([0.99, 0.98, 0.5, 0.97], [0, 1, 0, 0], [1, 1, 2, 1], threshold=0.975)
    assert got == {"coverage": pytest.approx(2 / 5), "error": pytest.approx(0.5), "acted": 2}
    none = llm.act_at([0.1], [0], [1], threshold=0.5)
    assert none["coverage"] == 0 and np.isnan(none["error"])


def test_best_coverage_in_hindsight():
    # Acting on the top two keeps error at 0; the third adds an error of weight 1 of 4.
    s, w, wt = [0.9, 0.8, 0.7], [0, 0, 1], [2, 1, 1]
    assert llm.hindsight_coverage(s, w, wt, alpha=0.1) == pytest.approx(0.75)
    assert llm.hindsight_coverage(s, w, wt, alpha=0.3) == pytest.approx(1.0)


def test_read_policy_module(tmp_path):
    p = tmp_path / "policy.js"
    p.write_text('// Generated\nexport default {"clear": {"threshold": 0.5}};\n')
    assert llm.read_policy(p) == {"clear": {"threshold": 0.5}}


class FakeClient:
    def __init__(self, replies):
        self.replies, self.seen = list(replies), []

    def __call__(self, messages):
        self.seen.append(messages)
        return self.replies.pop(0)


def test_ask_all_resumes_and_writes_one_line_per_ticket(tmp_path):
    out = tmp_path / "llm.jsonl"
    out.write_text(json.dumps({"id": "a", "reply": "{}", "answer": None}) + "\n")
    tasks = [("a", [{"role": "user", "content": "x"}], 1), ("b", [{"role": "user", "content": "y"}], 2)]
    client = FakeClient(['{"duplicate_of": 1, "confidence": 80}'])
    llm.ask_all(tasks, client, out, workers=1)
    lines = [json.loads(line) for line in out.read_text().splitlines()]
    assert [r["id"] for r in lines] == ["a", "b"]
    assert lines[1]["answer"] == [1, 0.8]
    assert len(client.seen) == 1  # "a" was already answered
