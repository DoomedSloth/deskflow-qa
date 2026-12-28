from contextlib import contextmanager, closing
from pathlib import Path
import sqlite3

from . import domain
from .domain import USERS, require, check_access, sla

SUMMARY_COLUMNS = "id, title, priority, author, assignee, state, version, created_at, first_response"


def initialize(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript("""
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS tickets(
            id INTEGER PRIMARY KEY, title TEXT NOT NULL, priority TEXT NOT NULL,
            author TEXT NOT NULL, assignee TEXT, state TEXT NOT NULL DEFAULT 'new',
            version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, first_response INTEGER,
            waiting_since INTEGER
        );
        CREATE TABLE IF NOT EXISTS history(
            ticket_id INTEGER NOT NULL REFERENCES tickets(id), version INTEGER NOT NULL,
            actor TEXT NOT NULL, kind TEXT NOT NULL, message TEXT, happened_at INTEGER NOT NULL,
            target TEXT, PRIMARY KEY(ticket_id, version)
        );
        CREATE INDEX IF NOT EXISTS inbox ON tickets(author, state, id);
        """)
        if "target" not in {row[1] for row in db.execute("PRAGMA table_info(history)")}:
            db.execute("ALTER TABLE history ADD COLUMN target TEXT")
        if "waiting_since" not in {row[1] for row in db.execute("PRAGMA table_info(tickets)")}:
            db.execute("ALTER TABLE tickets ADD COLUMN waiting_since INTEGER")
            # Backfill once. The event version, not the clock, determines message order.
            db.execute("""
                UPDATE tickets SET waiting_since = (
                    SELECT happened_at FROM history
                    WHERE ticket_id = tickets.id AND kind IN ('create', 'comment')
                      AND version > COALESCE((
                          SELECT MAX(version) FROM history
                          WHERE ticket_id = tickets.id AND kind = 'reply'
                      ), 0)
                    ORDER BY version LIMIT 1
                ) WHERE state IN ('new', 'working')
            """)


@contextmanager
def connection(path, *, write=False):
    with closing(sqlite3.connect(path, timeout=10)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield db


def append_event(db, ticket_id, version, user, kind, text, now, target=None):
    db.execute("""INSERT INTO history(ticket_id, version, actor, kind, message, happened_at, target)
                  VALUES(?,?,?,?,?,?,?)""", (ticket_id, version, user, kind, text, now, target))


def fetch(db, key, actor):
    row = db.execute("SELECT * FROM tickets WHERE id=?", (key,)).fetchone()
    require(row, 404, "missing", "Ticket not found.")
    check_access(row, actor)
    return dict(row)


def detail(db, key, actor, now, *, rules=domain):
    ticket = fetch(db, key, actor)
    rows = db.execute("SELECT * FROM history WHERE ticket_id=? ORDER BY version", (key,))
    return {**ticket, **rules.sla(ticket, now), "history": [dict(row) for row in rows]}


def inbox(db, user, state, now):
    query = f"SELECT {SUMMARY_COLUMNS} FROM tickets WHERE 1=1"
    values = []
    if USERS[user][1] == "customer":
        query += " AND author=?"
        values.append(user)
    if state:
        query += " AND state=?"
        values.append(state)
    rows = db.execute(query + " ORDER BY id DESC", values)
    return [{**row, **sla(row, now)} for row in rows]


def create(db, actor, title, priority, message, now, *, key=None):
    require(USERS[actor][1] == "customer", 403, "role", "Only customers can create tickets.")
    key = db.execute("""INSERT INTO tickets(id,title,priority,author,created_at,waiting_since)
                        VALUES(?,?,?,?,?,?)""", (key, title, priority, actor, now, now)).lastrowid
    append_event(db, key, 1, actor, "create", message, now)
    return detail(db, key, actor, now)


def apply(db, key, actor, kind, version, message, now, *, target=None, rules=domain):
    ticket = fetch(db, key, actor)
    result = rules.transition(ticket, actor, kind, version, now, target=target)
    db.execute("""UPDATE tickets SET assignee=:assignee, state=:state, version=:version,
                  first_response=:first_response, waiting_since=:waiting_since WHERE id=:id""", result)
    append_event(db, key, result["version"], actor, kind, message, now, target)
    return detail(db, key, actor, now, rules=rules)
