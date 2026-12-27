import pytest

pytestmark = pytest.mark.api


@pytest.mark.smoke
def test_resolve_and_close(resolved, act):
    """The customer accepts the resolution and closes the ticket."""
    closed = act(resolved,"close","ira")
    assert closed["state"] == "closed"
    assert [r["kind"] for r in closed["history"]] == ["create","claim","reply","resolve","close"]
    assert act(closed,"reopen","ira",409)["code"] == "state"


@pytest.mark.smoke
@pytest.mark.regression
def test_reopen_preserves_history(resolved, act):
    """Reopening preserves the assigned agent and prior messages."""
    item = act(resolved,"reopen","ira")
    assert item["state"] == "working"
    assert item["assignee"] == "mark"
    assert item["history"][:-1] == resolved["history"]
    assert item["first_response"] == resolved["first_response"]


@pytest.mark.regression
def test_cannot_resolve_without_reply(assigned, act):
    """Agents must reply before resolving a ticket."""
    assert act(assigned,"resolve",expected=409)["code"] == "answer"


@pytest.mark.regression
def test_second_reply_does_not_reset_sla(assigned, act, clock):
    """Subsequent replies preserve the first response time."""
    clock.advance(1800)
    first = act(assigned,"reply", message="I am checking the issue.")
    clock.advance(2000)
    second = act(first,"reply", message="I have an update.")
    assert second["first_response"] == first["first_response"]
    assert second["sla"] == "met"


def test_overdue_becomes_late(client, assigned, act, clock):
    """A late reply cannot erase an SLA breach."""
    clock.advance(3601)
    row = client.get("/api/tickets",headers={"X-User":"ira"}).json()[0]
    assert row["sla"] == "overdue"
    assert act(assigned,"reply",message="We are investigating.")["sla"] == "late"


@pytest.mark.parametrize("kind", ["reply","resolve"])
def test_only_assignee_can_work(answered, act, kind):
    """Only the assigned agent can reply or resolve the ticket."""
    body = {"message":"Message"} if kind=="reply" else {}
    assert act(answered,kind,"nina",403,**body)["code"] == "assignee"


def test_other_customer_has_no_access(client, resolved, act):
    """Customers cannot read or close another customer's ticket."""
    response = client.get(f"/api/tickets/{resolved['id']}",headers={"X-User":"oleg"})
    assert response.status_code == 403
    assert act(resolved,"close","oleg",403)["code"] == "access"


def test_roles_are_separate(ticket, resolved, act):
    """Customers cannot claim tickets and agents cannot accept resolutions."""
    assert act(ticket,"claim","ira",403)["code"] == "role"
    assert act(resolved,"close","mark",403)["code"] == "role"


@pytest.mark.regression
def test_stale_reply(assigned, act):
    """Only one of two replies based on the same version can be saved."""
    act(assigned,"reply",message="First reply")
    error = act(assigned,"reply",expected=409,message="Reply from an outdated tab")
    assert error["code"] == "stale"
