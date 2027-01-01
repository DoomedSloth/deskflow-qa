"""Fixed, read-only views of a single practice session."""
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict

View = Literal["ticket", "history", "versions", "response", "waiting"]
SQL_DIR = Path(__file__).resolve().parents[1] / "qa" / "sql"


class Options(BaseModel):
    model_config = ConfigDict(extra="forbid")
    view: View = "ticket"


class Inspection(BaseModel):
    view: View
    sql: str
    columns: list[str]
    rows: list[list[int | str | None]]
    truncated: bool
    now: int
    ticket_id: int | None
    version: int | None


def audit(filename, columns, select="SELECT * FROM violations"):
    """Reuse the QA checks verbatim inside a CTE with consistent result labels."""
    statement = (SQL_DIR / filename).read_text(encoding="utf-8").strip().removesuffix(";")
    return f"WITH violations({columns}) AS (\n{statement}\n)\n{select};"


VIEWS = {
    "ticket": """SELECT id, title, author, assignee, state, priority, version,
       created_at, first_response, waiting_since
FROM tickets;""",
    "history": """SELECT ticket_id, version, actor, kind, message, target, happened_at
FROM history
ORDER BY version DESC
LIMIT 100;""",
    "versions": audit("version_gaps.sql", "ticket_id", """SELECT t.id AS ticket_id, t.version, COUNT(h.version) AS event_count,
       MIN(h.version) AS first_version, MAX(h.version) AS last_version
FROM violations v JOIN tickets t ON v.ticket_id=t.id
LEFT JOIN history h ON h.ticket_id=t.id
GROUP BY t.id, t.version"""),
    "response": audit("response_mismatches.sql", "ticket_id, stored, expected"),
    "waiting": audit("waiting_mismatches.sql", "ticket_id, stored, expected"),
}


def inspect(db, view, now):
    ticket = db.execute("SELECT id, version FROM tickets").fetchone()
    sql = VIEWS[view]
    cursor = db.execute(sql)
    columns = [field[0] for field in cursor.description]
    rows = [list(row) for row in cursor]
    truncated = view == "history" and db.execute("SELECT 1 FROM history LIMIT 1 OFFSET 100").fetchone() is not None
    return dict(view=view, sql=sql, columns=columns, rows=rows, truncated=truncated, now=now,
                ticket_id=ticket and ticket["id"], version=ticket and ticket["version"])
