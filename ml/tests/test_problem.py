from hedge.problem import duplicate_burden

DAY = 86400.0


def rec(id_, created, dups=(), project="P", jira="J"):
    return {"id": id_, "jira": jira, "project": project, "created": created, "duplicates": list(dups)}


def test_a_late_report_is_one_linked_to_an_earlier_issue():
    out = duplicate_burden([
        rec("A", 0.0, ["B"]),
        rec("B", 10 * DAY, ["A"]),
        rec("C", 20 * DAY),
    ])
    assert out["issues"] == 3
    assert out["late_reports"] == 1
    assert out["share"] == 1 / 3
    assert out["median_gap_days"] == 10.0


def test_gap_runs_from_the_earliest_linked_issue():
    out = duplicate_burden([
        rec("A", 0.0, ["C"]),
        rec("B", 100 * DAY, ["C"]),
        rec("C", 400 * DAY, ["A", "B"]),
    ])
    assert out["late_reports"] == 1
    assert out["median_gap_days"] == 400.0
    assert out["over_year"] == 1.0


def test_undated_issues_and_links_are_skipped():
    out = duplicate_burden([
        rec("A", None, ["B"]),
        rec("B", 5 * DAY, ["A", "Z"]),
    ])
    assert out["issues"] == 1
    assert out["late_reports"] == 0
    assert out["median_gap_days"] is None


def test_same_timestamp_is_not_a_late_report():
    out = duplicate_burden([rec("A", 1.0, ["B"]), rec("B", 1.0, ["A"])])
    assert out["late_reports"] == 0


def test_shares_over_a_month_and_other_projects():
    out = duplicate_burden([
        rec("A", 0.0, ["B", "C"]),
        rec("B", 5 * DAY, ["A"]),
        rec("C", 60 * DAY, ["A"], project="Q"),
    ])
    assert out["late_reports"] == 2
    assert out["over_month"] == 0.5
    assert out["other_project"] == 0.5
    assert out["originals_refiled_twice"] == 1


def test_by_jira_and_exclusions():
    records = [
        rec("A", 0.0, ["B"], jira="X"),
        rec("B", DAY, ["A"], jira="X"),
        rec("C", 0.0, jira="Y"),
    ]
    out = duplicate_burden(records, by_jira=True)
    assert out["by_jira"]["X"]["late_reports"] == 1
    assert out["by_jira"]["Y"]["late_reports"] == 0
    assert duplicate_burden(records, exclude_jiras={"X"})["issues"] == 1


def test_an_original_counts_for_every_later_report_linked_to_it():
    # C's earliest link is Z, but C still re-files A, so A was filed again twice.
    out = duplicate_burden([
        rec("Z", 0.0, ["C"]),
        rec("A", 1 * DAY, ["B", "C"]),
        rec("B", 2 * DAY, ["A"]),
        rec("C", 3 * DAY, ["A", "Z"]),
    ])
    assert out["originals_refiled_twice"] == 1


def test_main_prints_without_late_reports(tmp_path):
    import gzip, json
    from hedge.problem import main

    src = tmp_path / "i.jsonl.gz"
    with gzip.open(src, "wt") as f:
        f.write(json.dumps(rec("A", 0.0)) + "\n")
    assert main([str(src), "--out", str(tmp_path / "o.json")]) == 0
