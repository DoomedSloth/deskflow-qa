"""Exercise the playground through its HTTP contract, including concurrent claims."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import httpx
import pytest

from desk import playground
from qa.live import serve

pytestmark = pytest.mark.api

START = 1767261600  # 2026-01-01 10:00:00 UTC
DEFECTS = ("DF-01", "DF-02", "DF-03", "DF-04")
IRA = {"X-User": "ira"}


def expect(response, status=200, code=None):
    assert response.status_code == status, response.text
    data = response.json()
    if code:
        assert data["code"] == code
    return data


def session(client, mode="stable"):
    data = expect(client.post("/api/lab", json={"mode": mode}), 201)
    assert data == {"id": data["id"], "mode": mode, "now": START, "ticket": None}
    return "/api/lab/" + data["id"]


def create(client, path, payload, **changes):
    return expect(client.post(path + "/tickets", headers=IRA, json=payload | changes), 201)


def action(client, path, ticket, kind, user="mark", status=200, code=None, **extra):
    response = client.post(f"{path}/tickets/{ticket['id']}/actions", headers={"X-User": user},
                           json={"kind": kind, "version": ticket["version"]} | extra)
    return expect(response, status, code)


def advance(client, path, seconds):
    return expect(client.post(path + "/clock", json={"seconds": seconds}))


@pytest.mark.smoke
def test_lab_isolation(client, ticket, payload):
    """Two labs and the regular desk can hold different tickets with the same numeric ID."""
    assert client.get("/playground").status_code == 200
    a, b = session(client, "buggy"), session(client)
    assert a != b
    left = create(client, a, payload, title="Left ticket")
    right = create(client, b, payload, title="Right ticket")
    assert left["id"] == right["id"] == ticket["id"]
    claimed = action(client, a, left, "claim")
    action(client, a, claimed, "resolve")
    assert advance(client, a, 86400)["now"] == START + 86400
    assert expect(client.get(b))["ticket"] == right
    assert expect(client.get(b))["now"] == START
    normal = f"/api/tickets/{ticket['id']}"
    assert expect(client.get(normal, headers=IRA)) == ticket
    assert expect(client.get("/api/queue", headers=IRA))["total"] == 1
    assert client.delete(a).status_code == 204
    expect(client.get(a), 404, "session")
    assert expect(client.get(b))["ticket"] == right


def test_lab_deadline_and_reset(client, payload):
    """Virtual time crosses the inclusive urgent deadline without appending an event."""
    path = session(client)
    initial = expect(client.get(path))
    ticket = create(client, path, payload, priority="urgent")
    assert ticket["created_at"] == START and ticket["deadline"] == START + 900
    on_time = advance(client, path, 900)
    assert on_time["ticket"]["sla"] == "pending"
    late = advance(client, path, 1)
    assert late["now"] == START + 901 and late["ticket"]["sla"] == "overdue"
    assert late["ticket"]["history"] == ticket["history"]
    assert expect(client.get(path)) == late
    assert expect(client.post(path + "/reset")) == initial
    fresh = create(client, path, payload, priority="urgent")
    assert fresh["created_at"] == START and fresh["version"] == 1


def test_lab_delayed_claim_after_reset(client, payload):
    """An old version-one claim cannot capture the next ticket after reset."""
    path = session(client)
    old = create(client, path, payload)
    expect(client.post(path + "/reset"))
    new = create(client, path, payload, title="Replacement ticket")
    assert new["id"] != old["id"]
    action(client, path, old, "claim", status=404, code="missing")
    assert expect(client.get(path))["ticket"] == new
    assert new["version"] == 1 and new["assignee"] is None


def probe(client, path, payload, defect):
    """Return whether the selected rule exhibits the known defect."""
    ticket = create(client, path, payload, priority="urgent" if defect == "DF-01" else "normal")
    owned = action(client, path, ticket, "claim")
    if defect == "DF-01":
        advance(client, path, 900)
        reply = action(client, path, owned, "reply", message="At the deadline")
        assert reply["first_response"] == START + 900 and reply["sla"] in ("met", "late")
        return reply["sla"] == "late"
    if defect == "DF-02":
        response = client.post(f"{path}/tickets/{owned['id']}/actions", headers={"X-User": "mark"},
                               json={"kind": "resolve", "version": owned["version"]})
        if response.status_code == 409:
            expect(response, 409, "answer")
            assert expect(client.get(path))["ticket"] == owned
            return False
        assert expect(response)["state"] == "resolved"
        return True
    if defect == "DF-03":
        advance(client, path, 900)
        advance(client, path, 900)
        first = action(client, path, owned, "reply", message="First")
        assert first["first_response"] == START + 1800
        advance(client, path, 3600)
        second = action(client, path, first, "reply", message="Second")
        assert (second["first_response"], second["sla"]) in (
            (START + 1800, "met"), (START + 5400, "late"))
        return second["first_response"] == START + 5400
    reply = action(client, path, owned, "reply", message="Fixed")
    resolved = action(client, path, reply, "resolve")
    reopened = action(client, path, resolved, "reopen", "ira")
    assert reopened["state"] == "working" and reopened["assignee"] in ("mark", None)
    return reopened["assignee"] is None


@pytest.mark.parametrize("mode,selected", [("stable", None), ("buggy", None)] +
                         [("challenge", case) for case in DEFECTS])
def test_lab_modes(monkeypatch, client, payload, mode, selected):
    """Reset between all four probes and verify exactly the requested set of defects."""
    if selected:
        # A second draw during reset would fail the test.
        choices = iter([selected])
        monkeypatch.setattr(playground, "choice", lambda options: next(choices))
    path = session(client, mode)
    initial = expect(client.get(path))
    assert set(initial) == {"id", "mode", "now", "ticket"}
    observed = set()
    for case in DEFECTS:
        if probe(client, path, payload, case):
            observed.add(case)
        assert expect(client.post(path + "/reset")) == initial
    expected = {"stable": set(), "buggy": set(DEFECTS), "challenge": {selected}}
    assert observed == expected[mode]
    check = client.post(path + "/check", json={"case_id": selected or "DF-01"})
    if selected:
        assert expect(check) == {"correct": True, "defect": selected}
    else:
        expect(check, 409, "mode")


def test_lab_guess_once(monkeypatch, client):
    """A wrong guess reveals the answer and reset cannot renew the attempt."""
    monkeypatch.setattr(playground, "choice", lambda options: "DF-03")
    path = session(client, "challenge")
    target = path + "/check"
    expect(client.post(target, json={"case_id": "DF-05"}), 422)
    result = expect(client.post(target, json={"case_id": "DF-02"}))
    assert result == {"correct": False, "defect": "DF-03"}
    expect(client.post(target, json={"case_id": "DF-03"}), 409, "checked")
    expect(client.post(path + "/reset"))
    expect(client.post(target, json={"case_id": "DF-03"}), 409, "checked")


@pytest.mark.parametrize("seconds", [0, -1, 60, 1.0, True, "900", None])
def test_lab_invalid_clock(client, seconds):
    """Only supported integer time increments may change the clock."""
    path = session(client)
    expect(client.post(path + "/clock", json={"seconds": seconds}), 422)
    assert expect(client.get(path))["now"] == START


def test_lab_rejected_writes(client, payload):
    """Role, validation, version and single-ticket checks preserve the session."""
    expect(client.post("/api/lab", json={"mode": "other"}), 422)
    path = session(client)
    tickets = path + "/tickets"
    expect(client.post(tickets, json=payload), 401, "profile")
    expect(client.post(tickets, headers={"X-User": "mark"}, json=payload), 403, "role")
    expect(client.post(tickets, headers=IRA, json=payload | {"title": ""}), 422)
    created = create(client, path, payload)
    expect(client.post(tickets, headers=IRA, json=payload), 409, "exists")
    action(client, path, created, "claim", user="ira", status=403, code="role")
    action(client, path, created, "claim", version=2, status=409, code="stale")
    action(client, path, created, "reply", status=422)
    action(client, path, created | {"id": 2}, "claim", status=404)
    assert expect(client.get(path))["ticket"] == created


def test_lab_expiration(monkeypatch, client, app):
    """Idle expiration uses elapsed real time, independent of the lab's virtual clock."""
    elapsed = 0
    monkeypatch.setattr(playground, "monotonic", lambda: elapsed)
    assert app.state.lab.ttl == 1800
    path = session(client)
    elapsed = 1799
    assert advance(client, path, 86400)["now"] == START + 86400
    elapsed += 1799
    assert expect(client.get(path))["now"] == START + 86400
    elapsed += 1800
    expect(client.get(path), 404, "session")
    expect(client.post(path + "/reset"), 404, "session")


def test_lab_capacity_and_busy(client, app):
    """An active session cannot be deleted and release makes room for a new one."""
    lab = app.state.lab
    assert lab.limit == 32
    lab.limit = 1
    path = session(client)
    with lab.use(path.rsplit("/", 1)[1]) as active:
        expect(client.delete(path), 409, "busy")
        expect(client.post("/api/lab", json={"mode": "stable"}), 429, "capacity")
        assert active.path.exists()
    assert client.delete(path).status_code == 204
    assert not active.path.exists()
    assert session(client) != path


def test_lab_cleanup(client, app):
    """Cleanup releases idle files and leaves a database in use available until release."""
    lab = app.state.lab
    active_id = session(client).rsplit("/", 1)[1]
    idle_id = session(client).rsplit("/", 1)[1]
    with lab.use(idle_id) as idle:
        assert idle.path.is_file()
    with lab.use(active_id) as active:
        lab.close()
        assert active.path.is_file() and not idle.path.exists()
    lab.close()
    assert not active.path.exists()


@pytest.mark.concurrency
@pytest.mark.network
def test_lab_race(app, payload):
    """Two HTTP clients claim version one concurrently and commit one history event."""
    with serve(app) as url, httpx.Client(base_url=url, trust_env=False, timeout=10) as client:
        path = session(client)
        ticket = create(client, path, payload)
        barrier = Barrier(2, timeout=10)

        def claim(agent):
            with httpx.Client(base_url=url, trust_env=False, timeout=10) as participant:
                barrier.wait()
                return agent, participant.post(f"{path}/tickets/{ticket['id']}/actions",
                                               headers={"X-User": agent}, json={"kind": "claim", "version": 1})

        with ThreadPoolExecutor(max_workers=2) as pool:
            winner, loser = sorted(pool.map(claim, ("mark", "nina")), key=lambda pair: pair[1].status_code)
        current = expect(client.get(path))["ticket"]
        assert current == expect(winner[1])
        expect(loser[1], 409, "stale")
        assert current["assignee"] == winner[0] and current["version"] == 2
        assert [(e["kind"], e["actor"]) for e in current["history"]] == [("create", "ira"), ("claim", winner[0])]
        assert client.delete(path).status_code == 204
