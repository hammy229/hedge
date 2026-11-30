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


def _rows(n_new=40, n_dup=10, seed=0):
    rng = np.random.default_rng(seed)
    rows = []
    for k in range(n_new + n_dup):
        dup = k < n_dup
        rows.append({
            "split": "test", "id": f"t{k}", "jira": "Apache", "project": f"Apache/P{k % 5}", "window": 500,
            "has_answer": dup, "right": 0, "top1": float(rng.normal(30 if dup else 10, 3)), "margin": 1.0,
            "entropy": 1.0, "summaryWords": 8.0, "hasDescription": 1.0, "logWindow": 6.2,
            "summaryOverlap": 0.9 if dup else 0.2, "logTopAgeDays": 3.0,
        })
    return rows


def _policy(threshold=0.5):
    from hedge.features import FEATURE_NAMES

    weights = {n: 0.0 for n in FEATURE_NAMES}
    weights["summaryOverlap"] = -10.0
    return {"clear": {"minWindow": 30, "model": {"bias": 5.0, "weights": weights},
                      "budgets": [{"alpha": 0.03, "calibrated": True, "threshold": threshold},
                                  {"alpha": 0.02, "calibrated": False, "threshold": None}]}}


def test_population_keeps_test_tickets_hedge_could_act_on():
    rows = [
        {"split": "test", "jira": "Apache", "window": 30},
        {"split": "test", "jira": "Apache", "window": 29},
        {"split": "test", "jira": "Mojang", "window": 900},
        {"split": "calibration", "jira": "Apache", "window": 900},
    ]
    assert llm.population(rows, min_window=30) == [rows[0]]


def test_summary_scores_both_on_the_same_weighted_tickets():
    rows = _rows()
    # The agent calls every ticket new with 99% confidence, duplicates included.
    s = llm.summarize(rows, [1.0] * len(rows), [0.99] * len(rows), _policy(), alphas=(0.02, 0.03), n_boot=50)
    assert s["tickets"] == 50 and s["duplicates"] == 10
    by = {b["alpha"]: b for b in s["budgets"]}
    assert by[0.02]["hedge"] is None  # not certified, so Hedge asks about everything
    assert by[0.03]["hedge"]["error"][0] == pytest.approx(0.0)  # gate separates the synthetic dups
    assert by[0.03]["hedge"]["coverage"][0] == pytest.approx(0.8)
    # At its word the agent clears everything, so its error is the duplicate rate.
    assert by[0.03]["llm_at_its_word"]["coverage"][0] == pytest.approx(1.0)
    assert by[0.03]["llm_at_its_word"]["error"][0] == pytest.approx(0.2)
    assert s["llm_says_new_on_duplicates"] == pytest.approx(1.0)
    assert "Agent at its word" in llm.render(s)


@pytest.mark.parametrize("text", ['{"duplicate_of": null, "confidence": NaN}', '{"duplicate_of": null, "confidence": Infinity}',
                                  '{"duplicate_of": NaN, "confidence": 50}', '{"duplicate_of": "inf", "confidence": 50}'])
def test_parse_answer_rejects_non_finite_numbers(text):
    assert llm.parse_answer(text, n_candidates=3) is None


def test_parse_answer_reads_nested_json_after_prose_braces():
    text = 'I think {this} is new. {"duplicate_of": null, "confidence": 70, "why": {"k": 1}}'
    assert llm.parse_answer(text, n_candidates=3) == (None, 0.7)


def test_ties_are_one_point_so_hindsight_cannot_split_them():
    # Four tickets tied at 0.9: one wrong. Splitting the tie would show 0% error at 75%.
    s, w, wt = [0.9, 0.9, 0.9, 0.9, 0.5], [0, 0, 0, 1, 0], [1, 1, 1, 1, 1]
    cov, risk = llm.weighted_risk_coverage(s, w, wt)
    assert cov.tolist() == [0.8, 1.0] and risk.tolist() == [0.25, 0.2]
    assert llm.hindsight_coverage(s, w, wt, alpha=0.1) == 0.0


def test_aurc_averages_inside_ties():
    # Tied pair, one wrong: random order gives risk 0.5 then 0.5 on average for the
    # first and 0.5 for both, so the area is 0.5. Order by wrong first would give 0.75.
    assert llm.weighted_aurc([1, 1], [1, 0], [1, 1]) == pytest.approx(0.5)
    # No ties: matches the step-curve mean of hedge.metrics.aurc.
    from hedge.metrics import aurc

    rng = np.random.default_rng(1)
    s, w = rng.random(100), (rng.random(100) < 0.2).astype(float)
    assert llm.weighted_aurc(s, w, np.ones(100)) == pytest.approx(aurc(s, w))


def test_ask_all_skips_a_cut_line_and_keeps_going_after_a_failed_call(tmp_path):
    out = tmp_path / "llm.jsonl"
    out.write_text(json.dumps({"id": "a", "reply": "{}", "answer": None}) + '\n{"id": "b", "rep')
    calls = []

    def client(messages):
        calls.append(messages[0]["content"])
        if messages[0]["content"] == "b":
            raise TimeoutError("slow")
        return '{"duplicate_of": null, "confidence": 90}'

    tasks = [(t, [{"role": "user", "content": t}], 1) for t in ("a", "b", "c")]
    assert llm.ask_all(tasks, client, out, workers=1) == 1
    recs = llm.read_answers(out)
    assert [r["id"] for r in recs] == ["a", "c"]  # b failed, retried next run
    assert calls == ["b", "c"]
    assert recs[1]["candidates"] == 1


def test_ask_all_stops_after_repeated_failures(tmp_path):
    def dead(messages):
        raise ConnectionError("down")

    tasks = [(str(i), [{"role": "user", "content": "x"}], 1) for i in range(20)]
    calls = []
    def counting(m):
        calls.append(1)
        return dead(m)
    assert llm.ask_all(tasks, counting, tmp_path / "o.jsonl", workers=1, max_failures=3) == 0
    assert len(calls) == 3


def test_answers_must_match_the_sample():
    picked = [{"id": "a"}, {"id": "b"}]
    with pytest.raises(SystemExit, match="1 sampled tickets unanswered"):
        llm.check_answers(picked, [{"id": "a"}])
    with pytest.raises(SystemExit, match="1 answers for tickets outside"):
        llm.check_answers(picked, [{"id": "a"}, {"id": "b"}, {"id": "z"}])
    assert set(llm.check_answers(picked, [{"id": "a"}, {"id": "b"}])) == {"a", "b"}


def test_answer_of_rereads_only_unreadable_records():
    assert llm.answer_of({"answer": [2, 0.6], "reply": "junk"}) == (2, 0.6)
    assert llm.answer_of({"answer": None, "reply": 'x {"duplicate_of": null, "confidence": 80, "a": {}}'}) == (None, 0.8)
    assert llm.answer_of({"answer": None, "reply": '{"duplicate_of": 3, "confidence": 80}', "candidates": 2}) is None


def test_baseline_module_is_what_the_app_reads(tmp_path):
    rows = _rows()
    s = llm.summarize(rows, [1.0] * len(rows), [0.99] * len(rows), _policy(), alphas=(0.02, 0.03), n_boot=20)
    js = llm.baseline_module(s, "Qwen3-4B")
    assert js.startswith("// Generated by ml/hedge/llm.py")
    p = tmp_path / "baseline.js"
    p.write_text(js)
    data = llm.read_policy(p)  # same export-default reader
    assert data["measured"] is True and data["model"] == "Qwen3-4B"
    by = {r["alpha"]: r for r in data["rows"]}
    assert by[0.02]["hedge"] is None
    assert by[0.03]["agent"]["coverage"][0] == pytest.approx(1.0)
    assert len(by[0.03]["hedge"]["error"]) == 3
    assert by[0.03]["agentLinks"] is None  # no named answers were passed


def test_baseline_module_writes_null_for_an_undefined_error():
    s = llm.summarize(_rows(), [1.0] * 50, [0.0] * 50, _policy(), alphas=(0.03,), n_boot=20)
    js = llm.baseline_module(s, "m")
    assert "NaN" not in js and '"error": [\n' in js


def test_summary_counts_new_tickets_the_agent_would_link():
    rows = _rows(n_new=40, n_dup=10)
    stated = [0.99] * 10 + [0.01] * 10 + [0.99] * 30  # 10 of 40 new tickets called duplicates, 99% sure
    s = llm.summarize(rows, [1.0] * 50, stated, _policy(), alphas=(0.03,), n_boot=20)
    assert s["llm_links_new_ticket"]["0.03"] == pytest.approx(0.25)


def test_summary_scores_links_at_its_word():
    rows = _rows(n_new=40, n_dup=10)
    for r in rows[:10]:
        r["rank"] = 1
    # Names candidate 1, 99% sure, on all 10 duplicates (right) and on 10 new tickets (wrong).
    named = [1] * 20 + [None] * 30
    stated = [0.01] * 20 + [0.99] * 30
    s = llm.summarize(rows, [1.0] * 50, stated, _policy(), alphas=(0.03,), n_boot=20, named=named)
    link = s["llm_links_at_its_word"]["0.03"]
    assert link["coverage"][0] == pytest.approx(0.4)
    assert link["error"][0] == pytest.approx(0.5)
    assert "If the agent linked" in llm.render(s)
