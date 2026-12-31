"""Verify the read-only dashboard using real case snapshots and workflow transitions."""
from contextlib import closing
import sqlite3
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient

from desk import analytics, storage, workspace
from desk.api import create_app

pytestmark = pytest.mark.api
URL = "/api/qa/analytics"
CASES, RUNS, DEFECTS = ("/api/qa/" + name for name in ("cases", "runs", "defects"))
CASE = dict(title="Export", module="Reports", priority="P2", steps="Private steps", expected="Private output")


def snapshot(client):
    response = client.get(URL)
    assert response.status_code == 200 and "Private" not in response.text
    return response.json()


def start(client, release, ids):
    body = dict(name="Check " + release, release=release, case_ids=ids)
    return client.post(RUNS, json=body).raise_for_status().json()


def finish(client, run, *statuses):
    path = RUNS + "/" + str(run["id"])
    for item, status in zip(run["items"], statuses, strict=True):
        body = dict(version=run["version"], status=status, notes="Private notes")
        run = client.put(f"{path}/results/{item['case']['id']}", json=body).raise_for_status().json()
    return client.post(path + "/finish", json={"version": run["version"]}).raise_for_status().json()


def defect(client, severity, steps):
    data = dict(title="Broken export", case_id=1, severity=severity, priority="P1", steps="Private steps",
                expected="Private expected", actual="Private actual", source="manual")
    row = client.post(DEFECTS, json=data).raise_for_status().json()
    path = f"{DEFECTS}/{row['id']}/transition"
    for status in steps:
        body = dict(version=row["version"], status=status, note="Private note")
        row = client.post(path, json=body).raise_for_status().json()
    return row


def test_analytics_empty(client):
    """Linked cases count references only, without implying any completed execution."""
    catalog = client.get(CASES).json()
    client.post(CASES, json=CASE).raise_for_status()
    data = snapshot(client)
    assert data == {
        "catalog": {"total": len(catalog)+1, "linked": sum(bool(c["test"]) for c in catalog)},
        "active_runs": 0, "latest_run": None, "releases": [], "activity": [],
        "defects": {"open": 0, "critical": 0,
                    "by_severity": dict(critical=0, high=0, medium=0, low=0),
                    "by_status": dict(open=0, in_progress=0, fixed=0, retest=0, closed=0, reopened=0)},
    }


def test_analytics_releases(client, clock):
    """Last finish wins per case, including tied times, blocked reruns and frozen revisions."""
    case = client.post(CASES, json=CASE).raise_for_status().json()
    key = case["id"]
    older_id = start(client, "RC", [key, 1])
    finish(client, start(client, "RC", [key, 2]), "failed", "passed")
    clock.advance(42)
    first = finish(client, older_id, "passed", "failed")
    assert snapshot(client)["latest_run"]["duration_seconds"] == 42
    client.put(f"{CASES}/{key}", json=dict(CASE, version=1, title="Updated", module="Changed")).raise_for_status()
    second = finish(client, start(client, "rc", [key]), "skipped")
    last = finish(client, start(client, "RC", [1, 2]), "blocked", "skipped")
    start(client, "RC", [key])
    data = snapshot(client)
    assert data["active_runs"] == 1
    assert data["latest_run"] == dict(id=last["id"], name="Check RC", release="RC",
                                     created_at=clock(), finished_at=clock(), duration_seconds=0)
    rc, lower = data["releases"]
    assert (rc["release"], rc["finished_at"], rc["run_count"]) == ("RC", clock(), 3)
    assert rc["counts"] == dict(passed=1, failed=0, blocked=1, skipped=1)
    by_id = {i["case_id"]: i for i in rc["items"]}
    assert len(rc["items"]) == 3 and by_id[1]["run_id"] == by_id[2]["run_id"] == last["id"]
    assert by_id[key] == dict(case_id=key, code=case["code"], title="Export", module="Reports",
                              version=1, status="passed", run_id=first["id"])
    assert lower["release"] == "rc" and lower["run_count"] == 1
    assert lower["counts"] == dict(passed=0, failed=0, blocked=0, skipped=1)
    assert lower["items"][0] == dict(by_id[key], module="Changed", title="Updated", version=2,
                                      run_id=second["id"], status="skipped")


def test_analytics_defects(client):
    """Only closed defects leave the open severity totals, and reopened ones count once."""
    path = ["in_progress", "fixed", "retest"]
    defect(client, "critical", path + ["closed"])
    defect(client, "critical", path + ["reopened"])
    defect(client, "medium", path)
    defect(client, "high", path[:2])
    defect(client, "low", [])
    assert snapshot(client)["defects"] == dict(
        open=4, critical=1, by_severity=dict(critical=1, high=1, medium=1, low=1),
        by_status=dict(open=1, in_progress=0, fixed=1, retest=1, closed=1, reopened=1))


def test_analytics_activity(client, clock):
    """Show at most eight events with stable ordering for simultaneous transitions."""
    for _ in range(3):
        start(client, "Old", [1])
    clock.advance(1)
    run = finish(client, start(client, "New", [1]), "failed")
    stamp = clock()
    clock.advance(1)
    statuses = ["in_progress", "fixed", "retest", "closed"]
    bug = defect(client, "high", statuses)
    data = snapshot(client)
    assert data["releases"][0]["counts"]["failed"] == 1
    assert data["activity"] == snapshot(client)["activity"]
    assert len(data["activity"]) == 8
    assert data["activity"][:5] == [
        dict(kind="defect", id=bug["id"], title=bug["title"], at=clock(), status=s)
        for s in reversed(["open"] + statuses)]
    assert data["activity"][5:7] == [
        dict(kind=kind, id=run["id"], title=run["name"], at=stamp, status=None)
        for kind in ("finished", "started")]


@pytest.mark.db
def test_analytics_snapshot(client, db_path, monkeypatch):
    """A concurrent commit between queries only becomes visible on the next request."""
    with closing(sqlite3.connect(db_path)) as db:
        assert db.execute("PRAGMA journal_mode=WAL").fetchone()[0] == "wal"
    original = analytics.defects
    def concurrent_write(db):
        with storage.connection(db_path, write=True) as other:
            row = other.execute("INSERT INTO qa_runs(name,release,created_at) VALUES('Race','RC',123)")
            assert row.lastrowid == 1
        return original(db)
    with monkeypatch.context() as patch:
        patch.setattr(analytics, "defects", concurrent_write)
        data = snapshot(client)
    assert data["active_runs"] == 0 and data["activity"] == []
    after = snapshot(client)
    assert after["active_runs"] == 1 and after["activity"][0]["title"] == "Race"


@pytest.mark.db
def test_analytics_migration(monkeypatch, db_path, tmp_path):
    """A 1.4 workspace retains edits, results and links when analytics cases are seeded."""
    manual = tmp_path / "manual.csv"
    lines = workspace.MANUAL.read_text(encoding="utf-8-sig").splitlines(True)
    manual.write_text("".join(lines[:76]), encoding="utf-8")
    with monkeypatch.context() as patch:
        patch.setattr(workspace, "MANUAL", manual)
        with TestClient(create_app(db_path)) as client:
            edited = client.put(CASES + "/1", json=dict(CASE, version=1)).raise_for_status().json()
            finish(client, start(client, "Old", [1]), "passed")
            defect(client, "critical", [])
            before = snapshot(client)
    for _ in range(2):
        with TestClient(create_app(db_path)) as client:
            catalog = client.get(CASES).json()
            assert catalog[0] == edited and len(catalog) == len(lines)-1
            assert catalog[75]["module"] == "Analytics"
            after = snapshot(client)
            assert after["catalog"]["total"] == len(catalog)
            assert after == dict(before, catalog=after["catalog"])


def test_analytics_demo(tmp_path):
    """The optional demo creates separate example data and refuses to replace an existing file."""
    path = tmp_path / "nested" / "demo.sqlite3"
    cmd = [sys.executable, "-m", "qa.demo_analytics", "--db", str(path)]
    subprocess.run(cmd, check=True)
    saved = path.read_bytes()
    retry = subprocess.run(cmd, capture_output=True, text=True)
    assert retry.returncode != 0 and "existing database" in retry.stderr and path.read_bytes() == saved
    with TestClient(create_app(path)) as client:
        data = snapshot(client)
        assert len(data["releases"]) == 6 and data["active_runs"] == 1
        assert data["defects"]["open"] == 3 and data["defects"]["by_status"]["closed"] == 1
        new, old = data["releases"][:2]
        assert new["run_count"] == 2 and new["counts"]["blocked"]
        a, b = [{i["case_id"]: i["status"] for i in r["items"]} for r in (old, new)]
        assert a.keys() - b.keys() and b.keys() - a.keys()
        changes = {(a[key], b[key]) for key in a.keys() & b.keys()}
        assert {("passed", "failed"), ("failed", "passed")} <= changes
