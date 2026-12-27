from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from desk import storage

pytestmark = pytest.mark.db


def sql(filename):
    return (Path(__file__).parents[1] / "qa" / "sql" / filename).read_text(encoding="utf-8")


def test_audit_versions(resolved, act, query):
    """Ticket versions are consecutive and the latest event matches the current version."""
    act(resolved,"close","ira")
    assert query(sql("version_gaps.sql")) == []
    assert query("SELECT version,actor FROM history ORDER BY version") == [
        (1,"ira"), (2,"mark"), (3,"mark"), (4,"mark"), (5,"ira")
    ]


@pytest.mark.parametrize("damage", [
    "DELETE FROM history WHERE ticket_id=? AND version=2",
    "DELETE FROM history WHERE ticket_id=?",
    "UPDATE tickets SET version=version+1 WHERE id=?",
], ids=["middle-gap", "missing-history", "wrong-version"])
def test_version_audit_detects_damage(answered, create_ticket, db_path, query, damage):
    """Only tickets whose versions disagree with the event sequence are flagged."""
    create_ticket()
    with storage.connection(db_path, write=True) as db:
        db.execute(damage, (answered["id"],))
    assert query(sql("version_gaps.sql")) == [(answered["id"],)]


def failing_audit(monkeypatch, app):
    def unavailable(*args):
        raise RuntimeError("audit offline")
    monkeypatch.setattr(storage,"append_event",unavailable)
    return TestClient(app, raise_server_exceptions=False)


def test_rollback_on_create_error(monkeypatch, app, payload, query):
    """A failed initial event leaves no ticket behind."""
    with failing_audit(monkeypatch, app) as failing:
        response = failing.post("/api/tickets", headers={"X-User": "ira"}, json=payload)
    assert response.status_code == 500
    assert query("SELECT * FROM tickets") == []
    assert query("SELECT * FROM history") == []


def test_rollback_on_event_error(monkeypatch, app, assigned, query):
    """Roll back the ticket update if the audit write fails."""
    with failing_audit(monkeypatch, app) as failing:
        response = failing.post(f"/api/tickets/{assigned['id']}/actions", headers={"X-User": "mark"},
                                json={"kind": "reply", "message": "Reply", "version": 2})
    assert response.status_code == 500
    assert query("SELECT version, first_response FROM tickets") == [(2,None)]
    assert query("SELECT COUNT(*) FROM history") == [(2,)]


def test_rejected_action_has_no_history(assigned, act, query):
    """A stale version leaves the history unchanged."""
    act(assigned,"reply",version=99,message="Stale reply",expected=409)
    assert query("SELECT kind FROM history ORDER BY version") == [("create",),("claim",)]


@pytest.mark.parametrize("priority,limit", [("urgent", 900), ("normal", 3600), ("low", 14400)])
def test_independent_sla_calculation(create_ticket, act, query, clock, priority, limit):
    """Check SQL and API results on both sides of each deadline."""
    expected = []
    for delay, outcome in [(limit - 1, "met"), (limit, "met"), (limit + 1, "late")]:
        row = act(create_ticket(priority=priority), "claim")
        clock.advance(delay)
        reply = act(row, "reply", message="Reply")
        assert reply["sla"] == outcome
        expected.append((row["id"], delay, outcome))
    assert query(sql("first_response.sql")) == expected


def test_clock_moves_backwards(create_ticket, act, query, clock):
    """The first recorded reply still determines SLA after a clock correction."""
    row = act(create_ticket(priority="urgent"), "claim")
    clock.advance(901)
    first = act(row, "reply", message="First reply")
    clock.advance(-2)
    second = act(first, "reply", message="Follow-up")
    assert second["sla"] == "late"
    assert query(sql("first_response.sql")) == [(row["id"], 901, "late")]
    assert query(sql("response_mismatches.sql")) == []


def test_response_mismatches(create_ticket, act, db_path, query):
    """Detect missing and incorrect reply times without flagging unanswered tickets."""
    create_ticket()
    rows = [act(act(create_ticket(), "claim"), "reply", message="Reply") for _ in range(3)]
    missing, wrong, deleted = [row["id"] for row in rows]
    timestamp = rows[0]["first_response"]
    assert query(sql("response_mismatches.sql")) == []
    with storage.connection(db_path, write=True) as db:
        db.execute("UPDATE tickets SET first_response=NULL WHERE id=?", (missing,))
        db.execute("UPDATE tickets SET first_response=first_response+1 WHERE id=?", (wrong,))
        db.execute("DELETE FROM history WHERE ticket_id=? AND kind='reply'", (deleted,))
    assert query(sql("response_mismatches.sql")) == [
        (missing, None, timestamp), (wrong, timestamp + 1, timestamp), (deleted, timestamp, None)
    ]


def test_queue_rollup(create_ticket, act, query):
    """Queue totals include unassigned tickets."""
    act(create_ticket(),"claim")
    act(create_ticket(user="oleg"),"claim")
    create_ticket()
    assert query(sql("queue.sql")) == [("mark","working",2),("unassigned","new",1)]
