"""Ticket workflow rules. Deadlines use UTC seconds and a 24/7 calendar."""
from dataclasses import dataclass

LIMITS = {"urgent": 15, "normal": 60, "low": 240}
USERS = {
    "ira": ("Irina", "customer"), "oleg": ("Oleg", "customer"),
    "mark": ("Mark", "agent"), "nina": ("Nina", "agent"),
}
AGENT_ACTIONS = {"claim", "reply", "resolve", "transfer"}
STATES = {"claim": {"new"}, "reply": {"working"}, "resolve": {"working"},
          "transfer": {"working"}, "comment": {"new", "working"},
          "close": {"resolved"}, "reopen": {"resolved"}}
NEXT = {"claim": "working", "reply": "working", "resolve": "resolved",
        "close": "closed", "reopen": "working"}


@dataclass
class RuleError(Exception):
    status: int
    code: str
    message: str


def require(condition, status, code, message):
    if not condition:
        raise RuleError(status, code, message)


def on_time(first, due):
    return first <= due


def sla(ticket, now, *, meets_deadline=on_time):
    due = ticket["created_at"] + LIMITS[ticket["priority"]] * 60
    first = ticket["first_response"]
    if first is None:
        result = "overdue" if now > due else "pending"
    else:
        result = "met" if meets_deadline(first, due) else "late"
    return {"deadline": due, "sla": result}


def check_access(ticket, user):
    require(USERS[user][1] == "agent" or ticket["author"] == user,
            403, "access", "You can only view your own tickets.")


def require_answer(ticket):
    require(ticket["first_response"] is not None and ticket["waiting_since"] is None, 409,
            "answer", "Reply to the latest customer message before resolving this ticket.")


def transition(ticket, actor, kind, version, now, *, target=None, check_resolution=require_answer):
    check_access(ticket, actor)
    expected_role = "agent" if kind in AGENT_ACTIONS else "customer"
    require(USERS[actor][1] == expected_role, 403, "role", "Your role cannot perform this action.")
    require(version == ticket["version"], 409, "stale", "This ticket has changed. Refresh the page.")
    require(ticket["state"] in STATES[kind], 409, "state", "This action is unavailable in the current state.")
    if kind in ("reply", "resolve", "transfer"):
        require(ticket["assignee"] == actor, 403, "assignee", "Another agent owns this ticket.")
    if kind == "transfer":
        require(target in USERS and USERS[target][1] == "agent" and target != actor,
                422, "target", "Choose another agent.")
    if kind == "resolve":
        check_resolution(ticket)
    new = {**ticket, "state": NEXT.get(kind, ticket["state"]), "version": version + 1}
    if kind == "claim":
        new["assignee"] = actor
    if kind == "transfer":
        new["assignee"] = target
    if kind == "comment" and ticket["waiting_since"] is None:
        new["waiting_since"] = now
    if kind == "reply":
        new["waiting_since"] = None
    if kind == "reply" and ticket["first_response"] is None:
        new["first_response"] = now
    return new
