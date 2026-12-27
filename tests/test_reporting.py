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
        return 0 if module == "qa.report" else 2

    monkeypatch.setattr(check, "run", crash)
    assert check.main(["--baseline", "--ui"]) == 2
    assert calls == ["qa.baseline", "pytest", "qa.browser", "qa.report"]
    data = report.build(tmp_path)
    assert data["tests"] == data["ui"] == data["collection"] == []
    assert not data["coverage"] and not any(bug["fixed_ok"] for bug in data["defects"])
    assert data["run"]["stages"]["collection"]["status"] == "not requested"
    assert data["run"]["stages"]["pytest"]["status"] == "failed"
    assert not (tmp_path / "DeskFlow-QA.html").exists()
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
