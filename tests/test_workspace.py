"""Workspace contracts and transaction boundaries against temporary SQLite databases."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from fastapi.testclient import TestClient

from desk import storage, workspace
from desk.api import create_app

pytestmark = pytest.mark.api
CASES, RUNS, DEFECTS = ("/api/qa/" + name for name in ("cases", "runs", "defects"))
CASE = dict(title="Export", module="Reports", priority="P2", steps="Click export", expected="File saved")
RUN = dict(name="Smoke", release="1.4", case_ids=[1])
FAIL = dict(version=1, status="failed", notes="No file")
BUG = dict(title="Missing file", case_id=1, severity="high", priority="P1", steps="Export",
           expected="File saved", actual="Nothing saved", source="manual")


def ok(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def rejected(response, code):
    data = ok(response, {"invalid": 422, "missing": 404}.get(code, 409))
    assert data["code"] == code and data["message"]


def test_workspace_cases(client):
    """Seed manual cases and preserve test links when editing a case."""
    assert client.get("/workspace").status_code == 200
    seed = ok(client.get(CASES))
    assert len(seed) == len(list(workspace.manual_cases()))
    assert seed[0]["code"] == "M01" and seed[0]["test"]
    row = ok(client.post(CASES, json=CASE), 201)
    assert row == dict(CASE, version=1, id=row["id"], code="TC-1001", test="", pre="")
    assert ok(client.get(f"{CASES}/{row['id']}")) == row
    edit = dict(CASE, title="   Updated   ", version=1)
    edited = ok(client.put(CASES + "/1", json=edit))
    assert (edited["title"], edited["version"], edited["test"]) == ("Updated", 2, seed[0]["test"])
    rejected(client.put(CASES + "/1", json=edit), "stale")
    assert ok(client.get(CASES + "/1")) == edited
    rejected(client.get(CASES + "/999999"), "missing")


def test_workspace_run(client, clock):
    """Run items retain their order and version even when the case is edited later."""
    original = ok(client.get(CASES + "/1"))
    run = ok(client.post(RUNS, json=dict(RUN, case_ids=[3, 1, 2, 4])), 201)
    path = RUNS + "/1"
    assert run["created_at"] == clock() and run["counts"]["pending"] == 4
    assert [i["case"]["id"] for i in run["items"]] == [3, 1, 2, 4]
    ok(client.put(CASES + "/1", json=dict(CASE, version=1)))
    assert ok(client.get(path)) == run
    rejected(client.post(path + "/finish", json={"version": 1}), "state")
    rejected(client.put(path + "/results/5", json=FAIL), "missing")
    for version, status in enumerate(["failed", "passed", "blocked", "skipped"], 1):
        run = ok(client.put(f"{path}/results/{version}", json=dict(FAIL, version=version, status=status)))
        assert run["version"] == version + 1
    assert run["items"][1]["case"] == original
    assert run["counts"] == dict(pending=0, failed=1, passed=1, blocked=1, skipped=1)
    rejected(client.put(path + "/results/1", json=FAIL), "stale")
    clock.advance(4)
    done = ok(client.post(path + "/finish", json={"version": 5}))
    assert done["finished_at"] == clock() and done["version"] == 6
    rejected(client.put(path + "/results/1", json=dict(FAIL, version=6)), "state")
    rejected(client.post(path + "/finish", json={"version": 6}), "state")
    assert ok(client.get(RUNS)) == [{k: v for k, v in done.items() if k != "items"}]
    rejected(client.get(RUNS + "/99"), "missing")


def test_workspace_defect(client, clock):
    """Retest history is append-only and never rewrites the failed run."""
    ok(client.post(RUNS, json=RUN), 201)
    body = dict(BUG, source="run", run_id=1)
    rejected(client.post(DEFECTS, json=body), "state")
    rejected(client.post(DEFECTS, json=dict(body, case_id=2)), "missing")
    ok(client.put(RUNS + "/1/results/1", json=FAIL))
    done = ok(client.post(RUNS + "/1/finish", json={"version": 2}))
    bug = ok(client.post(DEFECTS, json=body), 201)
    assert bug["case_code"] == "M01" and bug["created_at"] == clock()
    rejected(client.post(DEFECTS, json=body), "duplicate")
    path = DEFECTS + "/1/transition"
    history = [dict(version=1, status="open", at=clock(), note="")]
    assert bug["history"] == history
    steps = ["in_progress", "fixed", "retest", "reopened", "in_progress", "fixed", "retest", "closed"]
    for version, status in enumerate(steps, 1):
        clock.advance(30)
        change = dict(status=status, version=version, note="Checked again")
        if status in ("closed", "reopened"):
            rejected(client.post(path, json=dict(change, note=" ")), "invalid")
        bug = ok(client.post(path, json=change))
        history.append(dict(version=version+1, status=status, note=change["note"], at=clock()))
        assert bug["history"] == history and bug["updated_at"] == clock()
    rejected(client.post(path, json=change), "stale")
    rejected(client.post(path, json=dict(change, version=9, status="reopened")), "state")
    assert ok(client.get(DEFECTS + "/1")) == bug
    assert ok(client.get(DEFECTS)) == [{k: v for k, v in bug.items() if k != "history"}]
    done["items"][0]["defect_id"] = bug["id"]
    assert ok(client.get(RUNS + "/1")) == done
    for source in ("manual", "playground"):
        assert ok(client.post(DEFECTS, json=dict(BUG, source=source)), 201)["run_id"] is None


@pytest.mark.db
def test_workspace_migration(monkeypatch, db_path, tmp_path, clock):
    """Upgrade a ticket-only database twice, importing only new manual codes on restart."""
    storage.initialize(db_path)
    with storage.connection(db_path, write=True) as db:
        old = storage.create(db, "ira", "Existing", "urgent", "Help", clock())
    csv = tmp_path / "manual.csv"
    lines = workspace.MANUAL.read_text(encoding="utf-8").splitlines(True)
    csv.write_text("".join(lines[:2]), encoding="utf-8")
    monkeypatch.setattr(workspace, "MANUAL", csv)
    with TestClient(create_app(db_path)) as api:
        changed = ok(api.put(CASES + "/1", json=dict(CASE, version=1)))
        run = ok(api.post(RUNS, json=RUN), 201)
        bug = ok(api.post(DEFECTS, json=BUG), 201)
    csv.write_text("".join(lines[:3]), encoding="utf-8")
    with TestClient(create_app(db_path)) as api:
        cases = ok(api.get(CASES))
        assert len(cases) == 2 and cases[0] == changed and cases[1]["code"] == "M02"
        assert ok(api.get(RUNS + "/1")) == run
        assert ok(api.get(DEFECTS + "/1")) == bug
        assert ok(api.get("/api/tickets/1", headers={"X-User": "ira"})) == old


@pytest.mark.concurrency
def test_workspace_race(client):
    """Concurrent writes produce one new run version and at most one linked defect."""
    ok(client.post(RUNS, json=RUN), 201)
    barrier = Barrier(2, timeout=10)

    def race(call, error, success):
        def request(_):
            barrier.wait()
            return call()
        with ThreadPoolExecutor(max_workers=2) as pool:
            winner, loser = sorted(pool.map(request, range(2)), key=lambda r: r.status_code)
        ok(winner, success)
        rejected(loser, error)

    race(lambda: client.put(RUNS + "/1/results/1", json=FAIL), "stale", 200)
    race(lambda: client.post(DEFECTS, json=dict(BUG, source="run", run_id=1)), "duplicate", 201)
    race(lambda: client.post(DEFECTS + "/1/transition", json=dict(status="in_progress", version=1, note="")),
         "stale", 200)
    assert ok(client.get(RUNS + "/1"))["version"] == 2
    assert len(ok(client.get(DEFECTS + "/1"))["history"]) == 2


@pytest.mark.db
def test_workspace_rollback(client, db_path, query):
    """A failed activity insert rolls back both creation and status changes."""
    before = ok(client.post(DEFECTS, json=BUG), 201)
    with storage.connection(db_path, write=True) as db:
        db.execute("""CREATE TRIGGER reject_event BEFORE INSERT ON qa_history
                      BEGIN SELECT RAISE(ABORT,'history offline'); END""")
    import sqlite3
    with pytest.raises(sqlite3.IntegrityError, match="history offline"):
        client.post(DEFECTS, json=BUG)
    with pytest.raises(sqlite3.IntegrityError, match="history offline"):
        client.post(DEFECTS + "/1/transition", json=dict(status="in_progress", version=1, note=""))
    assert query("SELECT count(*) FROM qa_defects") == [(1,)]
    assert ok(client.get(DEFECTS + "/1")) == before


def test_workspace_validation(client):
    """Reject malformed requests and references without leaving partial rows."""
    for data in [dict(CASE, title=" "), dict(CASE, module="a"*61), dict(CASE, steps="a"*4001),
                 dict(CASE, priority="P4"), dict(CASE, extra=True)]:
        rejected(client.post(CASES, json=data), "invalid")
    for ids in [[], [1, 1], [True], [2**63], list(range(1, 202))]:
        rejected(client.post(RUNS, json=dict(RUN, case_ids=ids)), "invalid")
    rejected(client.post(RUNS, json=dict(RUN, case_ids=[1, 999999])), "missing")
    for data in [dict(BUG, actual=" "), dict(BUG, source="run"), dict(BUG, run_id=1),
                 dict(BUG, lab_id="forbidden"), dict(BUG, actual="a"*8001)]:
        rejected(client.post(DEFECTS, json=data), "invalid")
    assert ok(client.get(RUNS)) == ok(client.get(DEFECTS)) == []


def test_workspace_search(client):
    """Search Unicode, literal punctuation and IDs without returning full record bodies."""
    url = "/api/qa/search"
    def search(q):
        return ok(client.get(url, params={"q": q}))

    for i in range(6):
        case = ok(client.post(CASES, json=dict(CASE, module="ОтЧёТ%_")), 201)
        ok(client.post(RUNS, json=dict(RUN, release="ОтЧёТ%_")), 201)
        ok(client.post(DEFECTS, json=dict(BUG, case_id=case["id"], title="ОтЧёТ%_")), 201)
    results = search("отчёт%_")
    assert results == search("%_")
    for group, rows in results.items():
        last = case["id"] if group == "cases" else 6
        assert [row["id"] for row in rows] == list(range(last, last-5, -1))
    assert search("#1")["runs"] == [{"id": 1, "name": "Smoke"}]
    assert search("#1")["defects"] == [{"id": 1, "title": "ОтЧёТ%_"}]
    assert search(case["code"].lower())["defects"] == results["defects"][:1]
    assert search(case["code"])["cases"] == [{k: case[k] for k in ("id", "code", "title")}]
    for term in ["", " ", "x"*81]:
        rejected(client.get(url, params={"q": term}), "invalid")
