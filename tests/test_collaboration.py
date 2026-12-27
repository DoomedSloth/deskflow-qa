"""Customer follow-ups and transfers between agents."""
from contextlib import closing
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
    with TestClient(create_app(db_path)) as session:
        assert current(session, {"id": 7}) == response.json()
    assert query("SELECT version, kind, message, target FROM history ORDER BY version") == [
        (1, "create", "Original text", None), (2, "claim", None, None), (3, "transfer", None, "nina")
    ]
