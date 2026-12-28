"""Customer follow-ups and transfers between agents."""
from contextlib import closing
from pathlib import Path
import sqlite3

import pytest
from fastapi.testclient import TestClient

from desk import storage
from desk.api import create_app

pytestmark = pytest.mark.api


def current(client, ticket):
    response = client.get(f"/api/tickets/{ticket['id']}", headers={"X-User": "ira"})
    assert response.status_code == 200
    return response.json()


def test_comment_before_claim_preserves_deadline(ticket, act, clock):
    """A customer can add information without stopping the first reply clock."""
    clock.advance(3601)
    item = act(ticket, "comment", "ira", message=" " + "x" * 1000 + " ")
    assert item["history"][-1]["message"] == "x" * 1000
    assert (item["state"], item["assignee"], item["first_response"]) == ("new", None, None)
    assert (item["deadline"], item["sla"]) == (ticket["deadline"], "overdue")
    moved = act(act(item, "claim"), "transfer", target="nina")
    assert moved["first_response"] is None and moved["sla"] == "overdue"
    assert act(moved, "resolve", "nina", 409)["code"] == "answer"
    assert act(moved, "reply", "nina", message="Details received.")["sla"] == "late"


@pytest.mark.smoke
def test_transfer_with_unanswered_comment(answered, act, clock, client):
    """Only a reply after the last comment enables resolution, even at the same second."""
    item = act(answered, "comment", "ira", message="Still broken.")
    assert item["state"] == "working" and item["assignee"] == "mark"
    assert act(item, "resolve", expected=409)["code"] == "answer"
    moved = act(item, "transfer", target="nina")
    assert (moved["state"], moved["assignee"]) == ("working", "nina")
    assert moved["version"] == item["version"] + 1
    assert moved["history"][:-1] == item["history"]
    assert moved["history"][-1] == {
        "ticket_id": item["id"], "version": moved["version"], "actor": "mark",
        "kind": "transfer", "target": "nina", "message": None, "happened_at": clock(),
    }
    assert act(moved, "reply", expected=403, message="Old owner")["code"] == "assignee"
    assert act(moved, "resolve", "nina", 409)["code"] == "answer"
    assert current(client, moved) == moved
    clock.advance(3700)
    reply = act(moved, "reply", "nina", message="Please try again.")
    assert (reply["first_response"], reply["sla"]) == (answered["first_response"], "met")
    resolved = act(reply, "resolve", "nina")
    reopened = act(resolved, "reopen", "ira")
    assert reopened["assignee"] == "nina"
    returned = act(reopened, "transfer", "nina", target="mark")
    assert act(returned, "resolve")["state"] == "resolved"


@pytest.mark.parametrize("kind,user,fields,status,code", [
    ("comment", "oleg", {"message": "Other customer"}, 403, "access"),
    ("comment", "mark", {"message": "Agent"}, 403, "role"),
    ("transfer", "ira", {"target": "nina"}, 403, "role"),
    ("transfer", "nina", {"target": "mark"}, 403, "assignee"),
    ("transfer", "mark", {"target": "mark"}, 422, "target"),
    ("transfer", "mark", {"target": "ira"}, 422, "target"),
    ("transfer", "mark", {"target": "unknown"}, 422, "target"),
    ("transfer", "mark", {}, 422, None),
    ("transfer", "mark", {"target": "nina", "message": "Extra"}, 422, None),
    ("comment", "ira", {}, 422, None),
    ("comment", "ira", {"message": " "}, 422, None),
    ("comment", "ira", {"message": "x" * 1001}, 422, None),
    ("comment", "ira", {"message": "Text", "target": "mark"}, 422, None),
    ("reply", "mark", {"message": "Text", "target": "nina"}, 422, None),
], ids=["other-customer", "agent-comment", "customer-transfer", "other-agent",
        "self", "customer-target", "unknown", "missing-target", "transfer-message",
        "missing-comment", "blank", "long", "comment-target", "reply-target"])
def test_invalid_collaboration(client, assigned, act, kind, user, fields, status, code):
    """Rejected requests preserve the original ticket and all events."""
    error = act(assigned, kind, user, status, **fields)
    if code:
        assert error["code"] == code
    assert current(client, assigned) == assigned


def test_collaboration_state_limits(ticket, act, client):
    """Only working tickets can be transferred, and resolution stops comments."""
    assert act(ticket, "transfer", expected=409, target="nina")["code"] == "state"
    reply = act(act(ticket, "claim"), "reply", message="Fixed.")
    item = act(reply, "resolve")
    for state in ("resolved", "closed"):
        if state == "closed":
            item = act(item, "close", "ira")
        assert act(item, "comment", "ira", 409, message="Text")["code"] == "state"
        assert act(item, "transfer", expected=409, target="nina")["code"] == "state"
        assert current(client, item) == item


@pytest.mark.db
def test_transfer_rollback(assigned, client, act, monkeypatch):
    """An event failure rolls back the assignment and the incremented version."""
    def fail(*args):
        raise RuntimeError("history unavailable")

    monkeypatch.setattr(storage, "append_event", fail)
    with pytest.raises(RuntimeError, match="history unavailable"):
        act(assigned, "transfer", target="nina")
    assert current(client, assigned) == assigned


@pytest.mark.db
def test_upgrade_history_twice(db_path, query):
    """A six-column history survives two startups and accepts new transfer events."""
    with closing(sqlite3.connect(db_path)) as db:
        db.executescript("""
            CREATE TABLE tickets(id INTEGER PRIMARY KEY, title TEXT, priority TEXT, author TEXT,
                assignee TEXT, state TEXT, version INTEGER, created_at INTEGER, first_response INTEGER);
            CREATE TABLE history(ticket_id INTEGER REFERENCES tickets(id), version INTEGER,
                actor TEXT, kind TEXT, message TEXT, happened_at INTEGER, PRIMARY KEY(ticket_id, version));
            INSERT INTO tickets VALUES(7,'Old ticket','normal','ira','mark','working',2,100,NULL);
            INSERT INTO history VALUES(7,1,'ira','create','Original text',100),(7,2,'mark','claim',NULL,101);
        """)
    with TestClient(create_app(db_path)) as session:
        response = session.post("/api/tickets/7/actions", headers={"X-User": "mark"},
                                json={"kind": "transfer", "target": "nina", "version": 2})
        assert response.status_code == 200
        assert response.json()["waiting_since"] == 100
    with TestClient(create_app(db_path)) as session:
        assert current(session, {"id": 7}) == response.json()
    assert query("SELECT version, kind, message, target FROM history ORDER BY version") == [
        (1, "create", "Original text", None), (2, "claim", None, None), (3, "transfer", None, "nina")
    ]


def test_waiting_lifecycle(ticket, act, clock, client):
    """Only a reply clears the oldest outstanding message, independently of first-response SLA."""
    assert ticket["waiting_since"] == ticket["created_at"]
    clock.advance(60)
    claimed = act(act(ticket, "comment", "ira", message="Initial details"), "claim")
    assert claimed["waiting_since"] == ticket["created_at"]
    first = act(claimed, "reply", message="Try now")
    assert first["waiting_since"] is None
    clock.advance(4000)
    start = clock()
    item = act(first, "comment", "ira", message="Still broken")
    clock.advance(-10)
    item = act(item, "comment", "ira", message="Another detail")
    moved = act(item, "transfer", target="nina")
    assert moved["waiting_since"] == start
    assert current(client, moved) == moved
    assert act(moved, "resolve", "nina", 409)["code"] == "answer"
    second = act(moved, "reply", "nina", message="Fixed")
    assert second["waiting_since"] is None and second["first_response"] == first["first_response"]
    resolved = act(second, "resolve", "nina")
    reopened = act(resolved, "reopen", "ira")
    assert reopened["waiting_since"] is None
    closed = act(act(reopened, "resolve", "nina"), "close", "ira")
    assert closed["waiting_since"] is None


@pytest.mark.db
def test_waiting_migration(answered, act, clock, db_path, create_ticket):
    """Upgrade an existing history with a handoff and a backwards clock, then restart."""
    clock.advance(600)
    item = act(answered, "comment", "ira", message="Question")
    start = clock()
    moved = act(item, "transfer", target="nina")
    clock.advance(-50)
    latest = act(moved, "comment", "ira", message="More details")
    other = act(act(create_ticket(), "claim"), "reply", message="Complete")
    with storage.connection(db_path, write=True) as db:
        db.execute("ALTER TABLE tickets DROP COLUMN waiting_since")
    with TestClient(create_app(db_path)) as session:
        assert current(session, latest)["waiting_since"] == start
        assert current(session, other)["waiting_since"] is None
        updated = session.post(f"/api/tickets/{latest['id']}/actions", headers={"X-User": "nina"},
                               json={"kind": "reply", "message": "Thanks", "version": latest["version"]})
        assert updated.status_code == 200
    with TestClient(create_app(db_path)) as session:
        assert current(session, latest)["waiting_since"] is None


@pytest.mark.db
def test_waiting_mismatches(answered, act, clock, create_ticket, db_path, query):
    """Detect missing, extra and incorrect wait timestamps independently of stored values."""
    audit = (Path(__file__).parents[1] / "qa/sql/waiting_mismatches.sql").read_text(encoding="utf-8")
    clock.advance(100)
    item = act(answered, "comment", "ira", message="Question")
    start = clock()
    clock.advance(-10)
    act(item, "comment", "ira", message="Details")
    missing = create_ticket()
    extra = act(act(create_ticket(), "claim"), "reply", message="Reply")
    assert query(audit) == []
    with storage.connection(db_path, write=True) as db:
        db.execute("UPDATE tickets SET waiting_since=0 WHERE id IN (?,?)", (item["id"], extra["id"]))
        db.execute("UPDATE tickets SET waiting_since=NULL WHERE id=?", (missing["id"],))
    assert query(audit) == [
        (item["id"], 0, start), (missing["id"], None, missing["created_at"]), (extra["id"], 0, None)
    ]
