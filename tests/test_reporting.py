"""Verify report behavior without executing a nested test suite."""
from contextlib import nullcontext
import json

import pytest

from qa import check, collection, report, summary


def test_failed_stages(monkeypatch, tmp_path):
    """Missing outputs after a crash cannot reuse the previous run's successful results."""
    monkeypatch.setattr(check, "OUT", tmp_path)
    for name in ("DeskFlow-QA.html", "pytest.xml", "browser.json", "coverage.json", "collection.json"):
        (tmp_path / name).write_text("stale", encoding="utf-8")
    calls = []

    def crash(module, *args):
        calls.append(module)
        return 2

    monkeypatch.setattr(check, "run", crash)
    assert check.main(["--baseline", "--ui"]) == 2
    assert calls == ["qa.baseline", "pytest", "qa.browser"]
    data = report.build(tmp_path)
    assert data["tests"] == data["ui"] == data["collection"] == []
    assert not data["coverage"] and not any(bug["fixed_ok"] for bug in data["defects"])
    assert data["run"]["stages"]["collection"]["status"] == "not requested"
    assert data["run"]["stages"]["pytest"]["status"] == "failed"
    assert (tmp_path / "DeskFlow-QA.html").is_file()
    assert not (tmp_path / "collection.json").exists()


def test_partial_collection(monkeypatch, tmp_path):
    """A failed request blocks dependent steps and the summary counts verified requests only."""
    monkeypatch.setattr(collection, "ROOT", tmp_path)
    (tmp_path / "qa").mkdir()
    items = [{"name": name} for name in ("create", "claim", "reply")]
    (tmp_path / "qa/DeskFlow.postman_collection.json").write_text(json.dumps({"item": items}))

    def verify(client, item, row, key):
        if key:
            raise AssertionError("incorrect owner")
        return "1"

    monkeypatch.setattr(collection, "serve", lambda app: nullcontext("http://test"))
    monkeypatch.setattr(collection, "verify", verify)
    with pytest.raises(AssertionError, match="incorrect owner"):
        collection.main()
    folder = tmp_path / "artifacts"
    rows = report.read(folder / "collection.json")
    assert [row["result"] for row in rows] == ["passed", "failed", "blocked"]
    assert "incorrect owner" in rows[1]["error"]
    assert dict(summary.metrics(folder))["HTTPX collection"] == "1 of 3 passed"


@pytest.mark.parametrize("filename, payload, stage", [
    ("coverage.json", {}, "pytest"),
    ("browser.json", {"status": "passed", "items": [
        {"id": "U01", "title": "Open queue", "status": "failed", "duration_ms": 10}]}, "ui"),
])
def test_bad_evidence(monkeypatch, tmp_path, filename, payload, stage):
    """A zero exit code cannot hide malformed coverage or a failed browser scenario."""
    monkeypatch.setattr(check, "OUT", tmp_path)

    def simulate(module, *args):
        if module == "pytest":
            (tmp_path / "pytest.xml").write_text('<testsuite><testcase name="case"/></testsuite>')
        if module == ("pytest" if stage == "pytest" else "qa.browser"):
            (tmp_path / filename).write_text(json.dumps(payload))
        return 0

    monkeypatch.setattr(check, "run", simulate)
    assert check.main(["--ui"] if stage == "ui" else []) == 2
    data = report.build(tmp_path)
    outcome = data["run"]["stages"][stage]
    assert outcome["status"] == "failed"
    assert filename in outcome["errors"][0]
    assert "failed" in dict(summary.metrics(tmp_path))[f"Stage · {stage}"]
    if stage == "ui":
        assert data["ui"][0]["status"] == "failed"
    else:
        assert data["totals"] == {}


def test_trace_parameters_and_browser():
    """Show every parameter's contribution and the observed browser outcome."""
    cases = [{"id": "M01", "test": "test_clock"}, {"id": "M02", "test": "U01"},
             {"id": "M03", "test": "test_clock"}]
    rows = [{"name": "test_clock[before]", "module": "time", "status": "passed"},
            {"name": "test_clock[after]", "module": "time", "status": "failure"}]
    ui = [{"id": "U01", "status": "passed"}]
    assert report.trace_cases(cases, rows, ui, ["pytest", "ui"]) == []
    assert [c["status"] for c in cases] == ["failed", "passed", "failed"]
    assert (cases[0]["passed"], cases[0]["total"]) == (1, 2)


def test_trace_incomplete_run():
    """A filtered or unrequested test has no recorded outcome. A skip stays visible."""
    cases = [{"id": "M01", "test": "U01"}, {"id": "M02", "test": "test_other"},
             {"id": "M03", "test": "test_clock"}]
    rows = [{"name": "test_clock", "module": "time", "status": "skipped"}]
    assert report.trace_cases(cases, rows, [], []) == []
    assert [c["status"] for c in cases] == ["not run", "not run", "skipped"]


def test_trace_invalid_references():
    """Identify broken references, missing links, duplicate IDs and ambiguous names."""
    cases = [{"id": "M01", "test": "test_removed"}, {"id": "M02", "test": "U99"},
             {"id": "M03", "test": ""}, {"id": "M04", "test": "U01"},
             {"id": "M05", "test": "test_clock"}, {"id": "M06", "test": "U01"},
             {"id": " M06 ", "test": "U02"}, {"id": "", "test": "U01"}]
    rows = [{"name": "test_clock", "module": module, "status": "passed"} for module in ("a", "b")]
    errors = report.trace_cases(cases, rows, [{"id": "U01", "status": "passed"}] * 2, ["pytest", "ui"])
    assert len(errors) == len(cases)
    assert all(c["status"] == "invalid link" for c in cases)
    assert "no pytest result for test_removed" in errors[0]
    assert "no ui result for U99" in errors[1]
    assert "missing automated test" in errors[2]
    assert "duplicate result" in errors[3] and "ambiguous" in errors[4]
    assert "duplicate case ID M06" in errors[5] and "duplicate case ID M06" in errors[6]
    assert "missing case ID" in errors[7]
    assert report.trace_cases([], [], [], []) == ["manual.csv contains no cases"]


def test_trace_failure_is_visible(monkeypatch, tmp_path):
    """Report a broken reference even when all executed tests passed."""
    monkeypatch.setattr(check, "OUT", tmp_path)
    monkeypatch.delenv("PYTEST_ADDOPTS", raising=False)

    def simulate(module, *args):
        (tmp_path / "pytest.xml").write_text('<testsuite><testcase name="test_single"/></testsuite>')
        stats = dict(num_statements=1, covered_lines=1, num_branches=0,
                     covered_branches=0, percent_covered=100)
        coverage = {"files": {"app.py": {"summary": stats}}, "totals": stats}
        (tmp_path / "coverage.json").write_text(json.dumps(coverage))
        return 0

    monkeypatch.setattr(check, "run", simulate)
    assert check.main([]) == 2
    run = report.read(tmp_path / "run.json")
    assert run["stages"]["pytest"]["status"] == "passed"
    assert run["links"]["not_run"] > 0
    assert "no pytest result" in run["links"]["errors"][0]
    assert "Invalid link" in dict(summary.metrics(tmp_path))
    assert "no pytest result" in (tmp_path / "DeskFlow-QA.html").read_text(encoding="utf-8")
    monkeypatch.setenv("PYTEST_ADDOPTS", "-k test_single")
    assert check.main([]) == 0
    assert report.read(tmp_path / "run.json")["links"]["errors"] == []
