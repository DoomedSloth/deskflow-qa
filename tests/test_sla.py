"""First response deadlines and ticket state transitions."""
import pytest

from desk.domain import RuleError, sla, transition

pytestmark = pytest.mark.unit


@pytest.mark.parametrize("priority,seconds", [("urgent",900), ("normal",3600), ("low",14400)])
@pytest.mark.parametrize("offset,expected", [(-1,"pending"), (0,"pending"), (1,"overdue")],
                         ids=["one-second-left","deadline","expired"])
def test_open_deadline(clock, priority, seconds, offset, expected):
    """A ticket becomes overdue only after the deadline."""
    ticket = dict(created_at=clock(), priority=priority, first_response=None)
    due = clock() + seconds
    clock.advance(seconds + offset)
    assert sla(ticket, clock()) == {"deadline":due, "sla":expected}


@pytest.mark.regression
@pytest.mark.parametrize("delta,expected", [(-1, "met"), (0, "met"), (1, "late")],
                         ids=["early","on-time","late"])
def test_first_response_boundary(delta, expected):
    """A reply exactly at the deadline meets the SLA."""
    item = {"created_at":100, "priority":"urgent", "first_response":1000+delta}
    assert sla(item, 10_000)["sla"] == expected


@pytest.mark.parametrize("kind", ["reply","resolve","reopen","close"])
def test_no_shortcuts_from_new(kind):
    """A new ticket must be claimed before any other action."""
    item = dict(author="ira", state="new", version=1)
    actor = "ira" if kind in {"reopen","close"} else "mark"
    with pytest.raises(RuleError) as error:
        transition(item, actor, kind, 1, 150)
    assert (error.value.status, error.value.code) == (409,"state")


def test_transition_does_not_mutate_input():
    """Claiming a ticket returns a new version and leaves the input unchanged."""
    source = dict(author="ira", state="new", version=1, assignee=None)
    after = transition(source, "mark", "claim", 1, 120)
    assert source["state"] == "new" and source["assignee"] is None
    assert (after["state"], after["assignee"], after["version"]) == ("working","mark",2)
