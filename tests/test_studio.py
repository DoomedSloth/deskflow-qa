"""Verify the API Studio inspector against real, isolated practice sessions."""
import pytest

from desk import playground, storage

pytestmark = pytest.mark.api
TICKET = ["id", "title", "author", "assignee", "state", "priority", "version",
          "created_at", "first_response", "waiting_since"]
HISTORY = ["ticket_id", "version", "actor", "kind", "message", "target", "happened_at"]
VERSIONS = ["ticket_id", "version", "event_count", "first_version", "last_version"]
TIMES = ["ticket_id", "stored", "expected"]


def lab(client, mode="stable"):
    response = client.post("/api/lab", json={"mode": mode}).raise_for_status()
    return "/api/lab/" + response.json()["id"]


def create(client, path, payload):
    response = client.post(path + "/tickets", headers={"X-User": "ira"}, json=payload)
    return response.raise_for_status().json()


def inspect(client, path, view):
    response = client.get(path + "/inspect", params={"view": view}).raise_for_status()
    data = response.json()
    assert data["view"] == view and data["sql"]
    assert path.split("/")[-1] not in response.text
    return data


def act(client, path, ticket, kind, actor="mark", **fields):
    response = client.post(f"{path}/tickets/{ticket['id']}/actions", headers={"X-User": actor},
                           json=dict(kind=kind, version=ticket["version"], **fields))
    return response.raise_for_status().json()


@pytest.mark.smoke
def test_studio_empty(client):
    """All five views retain column names before a ticket exists."""
    assert client.get("/studio").status_code == 200
    path = lab(client)
    for view, columns in [("ticket", TICKET), ("history", HISTORY), ("versions", VERSIONS),
                          ("response", TIMES), ("waiting", TIMES)]:
        data = inspect(client, path, view)
        assert data == dict(view=view, sql=data["sql"], columns=columns, rows=[], truncated=False,
                            ticket_id=None, version=None, now=playground.START)
    assert client.get(path + "/inspect").json() == inspect(client, path, "ticket")


@pytest.mark.db
def test_studio_history(client, app, payload):
    """Exactly 100 events fit. The 101st displaces the oldest and sets the warning."""
    path = lab(client)
    ticket = create(client, path, payload)
    with app.state.lab.use(path.split("/")[-1]) as session:
        with storage.connection(session.path, write=True) as db:
            for version in range(1, 100):
                ticket = storage.apply(db, ticket["id"], "ira", "comment", version,
                                       f"Comment {version}", playground.START)
        full = inspect(client, path, "history")
        assert not full["truncated"] and len(full["rows"]) == 100
        assert full["rows"][-1][3] == "create"
        ticket = act(client, path, ticket, "claim")
        limited = inspect(client, path, "history")
        assert limited["version"] == 101 and limited["truncated"]
        assert limited["rows"] == [[e[k] for k in HISTORY] for e in ticket["history"][:0:-1]]
        with storage.connection(session.path) as db:
            assert [list(r) for r in db.execute(limited["sql"])] == limited["rows"]
    assert inspect(client, path, "versions")["rows"] == []


def test_studio_response(client, payload):
    """Only Buggy DF-03 overwrites the original reply timestamp after a later reply."""
    for mode in ("stable", "buggy"):
        path = lab(client, mode)
        claimed = act(client, path, create(client, path, payload), "claim")
        assert not inspect(client, path, "response")["rows"]
        first = act(client, path, claimed, "reply", message="Checking")
        client.post(path + "/clock", json={"seconds": 3600}).raise_for_status()
        second = act(client, path, first, "reply", message="Fixed")
        check = inspect(client, path, "response")
        assert check["now"] == playground.START + 3600
        expected = [[second["id"], check["now"], first["first_response"]]] if mode == "buggy" else []
        assert check["rows"] == expected


@pytest.mark.db
def test_studio_waiting(client, app, payload):
    """Follow-ups wait from the oldest unanswered comment even across transfers."""
    path = lab(client)
    item = act(client, path, create(client, path, payload), "claim")
    item = act(client, path, item, "reply", message="Done")
    client.post(path + "/clock", json={"seconds": 900}).raise_for_status()
    item = act(client, path, item, "comment", "ira", message="Still broken")
    client.post(path + "/clock", json={"seconds": 1}).raise_for_status()
    item = act(client, path, item, "comment", "ira", message="On mobile")
    moved = act(client, path, item, "transfer", target="nina")
    assert inspect(client, path, "history")["rows"][0][5] == "nina"
    assert not inspect(client, path, "waiting")["rows"]
    with app.state.lab.use(path.split("/")[-1]) as session, storage.connection(session.path, write=True) as db:
        db.execute("UPDATE tickets SET waiting_since=NULL")
    assert inspect(client, path, "waiting")["rows"] == [[item["id"], None, playground.START + 900]]
    act(client, path, moved, "reply", "nina", message="Retry now")
    assert not inspect(client, path, "waiting")["rows"]


@pytest.mark.db
def test_studio_versions(client, app, payload):
    """A missing middle event and complete loss of the journal both produce a finding."""
    path = lab(client)
    item = act(client, path, create(client, path, payload), "claim")
    act(client, path, item, "reply", message="Hello")
    with app.state.lab.use(path.split("/")[-1]) as session:
        with storage.connection(session.path, write=True) as db:
            db.execute("DELETE FROM history WHERE version=2")
        assert inspect(client, path, "versions")["rows"] == [[1, 3, 2, 1, 3]]
        with storage.connection(session.path, write=True) as db:
            db.execute("DELETE FROM history")
        assert inspect(client, path, "versions")["rows"] == [[1, 3, 0, None, None]]
        assert inspect(client, path, "response")["rows"] == [[1, playground.START, None]]


def test_studio_isolation(client, ticket, payload, monkeypatch):
    """A reset or expired session cannot reveal a ticket from a different database."""
    monkeypatch.setattr(playground, "monotonic", lambda: 10)
    first, second = lab(client), lab(client, "challenge")
    created = create(client, first, dict(payload, title="Local only"))
    data = inspect(client, first, "ticket")
    assert data["ticket_id"] == ticket["id"] == created["id"]
    assert data["rows"] == [[created[key] for key in TICKET]]
    assert not inspect(client, second, "ticket")["rows"]
    client.post(first + "/reset").raise_for_status()
    assert not inspect(client, first, "history")["rows"]
    replacement = create(client, first, payload)
    assert inspect(client, first, "ticket")["ticket_id"] == replacement["id"] != created["id"]
    monkeypatch.setattr(playground, "monotonic", lambda: 1810)
    for path in (first, "/api/lab/unknown"):
        response = client.get(path + "/inspect")
        assert response.status_code == 404 and response.json()["code"] == "session"
    assert client.get(f"/api/tickets/{ticket['id']}", headers={"X-User": "ira"}).json() == ticket


def test_studio_validation(client):
    """The inspector only accepts the named queries and has no SQL input."""
    path = lab(client) + "/inspect"
    for params in [{"view": ""}, {"view": "lab"}, {"sql": "SELECT 1"}, {"view": "ticket", "limit": 999}]:
        assert client.get(path, params=params).status_code == 422
    assert client.post(path, json={"view": "ticket"}).status_code == 405
