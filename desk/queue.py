"""Paginated queue reads. A page and its counters use the same SQLite snapshot."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .domain import LIMITS, USERS, require, sla
from .storage import SUMMARY_COLUMNS

State = Literal["new", "working", "resolved", "closed"]
Priority = Literal["urgent", "normal", "low"]
Sla = Literal["pending", "overdue", "met", "late"]


class Filters(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    q: str = Field("", max_length=80, description="Subject substring or exact #ticket number")
    state: State | None = None
    priority: Priority | None = None
    scope: Literal["mine", "unassigned"] | None = Field(None, description="Agents only")
    sla: Sla | None = None
    needs_reply: bool | None = None
    sort: Literal["newest", "deadline", "waiting"] = "newest"
    limit: int = Field(25, ge=1, le=100)
    offset: int = Field(0, ge=0, le=2**63 - 1)


# Explicit projection keeps the SQL deadline helper and any future private columns out of items.
QUEUE_COLUMNS = SUMMARY_COLUMNS + ", waiting_since"

# Only fixed expressions are interpolated. The query string and profile are bound values.
SLA_FILTERS = {
    "overdue": "first_response IS NULL AND due < :now",
    "pending": "first_response IS NULL AND due >= :now",
    "met": "first_response <= due",
    "late": "first_response > due",
}


def match_sql(db, filters, params):
    """Build the same predicate for counting and fetching filtered rows."""
    conditions = []
    if filters.state:
        conditions.append("state = :state")
    if filters.priority:
        conditions.append("priority = :priority")
    if filters.scope == "mine":
        conditions.append("assignee = :user")
    elif filters.scope == "unassigned":
        conditions.append("assignee IS NULL")
    if filters.sla:
        conditions.append(SLA_FILTERS[filters.sla])
    if filters.needs_reply is not None:
        conditions.append("waiting_since IS NOT NULL" if filters.needs_reply else "waiting_since IS NULL")
    if filters.q:
        if filters.q.startswith("#") and filters.q[1:].isascii() and filters.q[1:].isdigit():
            number = int(filters.q[1:])
            params["key"] = number if number < 2**63 else 0
            conditions.append("id = :key")
        else:
            # SQLite's built-in lower() only folds ASCII. Treat % and _ literally.
            db.create_function("casefold", 1, str.casefold, deterministic=True)
            params["term"] = filters.q.casefold()
            conditions.append("instr(casefold(title), :term) > 0")

    return " AND ".join(conditions) or "1"


def page(db, user, filters, now):
    customer = USERS[user][1] == "customer"
    require(not customer or filters.scope is None, 403, "role", "Only agents can filter by assignment.")
    params = {**filters.model_dump(), "user": user, "now": now,
              **{name: minutes * 60 for name, minutes in LIMITS.items()}}
    visible = "author = :user" if customer else "1"
    source = f"""
        WITH visible AS (
            SELECT {QUEUE_COLUMNS}, created_at + CASE priority
                WHEN 'urgent' THEN :urgent WHEN 'normal' THEN :normal ELSE :low END AS due
            FROM tickets WHERE {visible}
        )
    """
    match = match_sql(db, filters, params)
    stats = dict(db.execute(source + f"""
        SELECT COUNT(*) AS total,
               COUNT(*) FILTER (WHERE state = 'new') AS new,
               COUNT(*) FILTER (WHERE state = 'working') AS working,
               COUNT(*) FILTER (WHERE {SLA_FILTERS['overdue']}) AS overdue,
               COUNT(waiting_since) AS waiting,
               COUNT(*) FILTER (WHERE {match}) AS matches
        FROM visible
    """, params).fetchone())
    order = "id DESC"
    if filters.sort == "deadline":
        order = "first_response IS NOT NULL, CASE WHEN first_response IS NULL THEN due END, id DESC"
    elif filters.sort == "waiting":
        order = "waiting_since IS NULL, waiting_since, id DESC"
    rows = db.execute(source + f"""
        SELECT {QUEUE_COLUMNS} FROM visible WHERE {match} ORDER BY {order} LIMIT :limit OFFSET :offset
    """, params)
    items = [{**row, **sla(row, now)} for row in rows]
    return {"items": items, "total": stats.pop("matches"), "stats": stats}
