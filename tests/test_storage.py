from pathlib import Path
import pytest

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


def test_rollback_on_event_error(monkeypatch, app, assigned, query, clock):
    """Roll back the ticket update if the audit write fails."""
    def unavailable(*args):
        raise RuntimeError("audit offline")
    monkeypatch.setattr(storage,"append_event",unavailable)
    from fastapi.testclient import TestClient
    with TestClient(app, raise_server_exceptions=False) as failing:
        response = failing.post(f"/api/tickets/{assigned['id']}/actions",headers={"X-User":"mark"},
                                json={"kind":"reply","message":"Reply","version":2})
    assert response.status_code == 500
    assert query("SELECT version, first_response FROM tickets") == [(2,None)]
    assert query("SELECT COUNT(*) FROM history") == [(2,)]


def test_rejected_action_has_no_history(assigned, act, query):
    """A stale version leaves the history unchanged."""
    act(assigned,"reply",version=99,message="Stale reply",expected=409)
    assert query("SELECT kind FROM history ORDER BY version") == [("create",),("claim",)]


def test_independent_sla_calculation(create_ticket, act, query, clock):
    """An independent SQL query distinguishes an on-time reply from a late one."""
    for delay in (900,901):
        row = act(create_ticket(priority="urgent"),"claim")
        clock.advance(delay)
        act(row,"reply",message="Reply")
    assert query(sql("first_response.sql")) == [(1,900,"met"),(2,901,"late")]


def test_queue_rollup(create_ticket, act, query):
    """Queue totals include unassigned tickets."""
    act(create_ticket(),"claim")
    act(create_ticket(user="oleg"),"claim")
    create_ticket()
    assert query(sql("queue.sql")) == [("mark","working",2),("unassigned","new",1)]
