from contextlib import contextmanager, closing
from pathlib import Path
import sqlite3

from .domain import USERS, require, check_access, transition, sla


def initialize(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS tickets(
            id INTEGER PRIMARY KEY, title TEXT NOT NULL, priority TEXT NOT NULL,
            author TEXT NOT NULL, assignee TEXT, state TEXT NOT NULL DEFAULT 'new',
            version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, first_response INTEGER
        );
        CREATE TABLE IF NOT EXISTS history(
            ticket_id INTEGER NOT NULL REFERENCES tickets(id), version INTEGER NOT NULL,
            actor TEXT NOT NULL, kind TEXT NOT NULL, message TEXT, happened_at INTEGER NOT NULL,
            PRIMARY KEY(ticket_id, version)
        );
        CREATE INDEX IF NOT EXISTS inbox ON tickets(author, state, id);
        """)


@contextmanager
def connection(path, *, write=False):
    with closing(sqlite3.connect(path, timeout=10)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield db


def append_event(db, ticket_id, version, user, kind, text, now):
    db.execute("INSERT INTO history VALUES(?,?,?,?,?,?)",
               (ticket_id, version, user, kind, text, now))


def fetch(db, key, actor):
    row = db.execute("SELECT * FROM tickets WHERE id=?", (key,)).fetchone()
    require(row, 404, "missing", "Ticket not found.")
    check_access(row, actor)
    return dict(row)


def detail(db, key, actor, now):
    ticket = fetch(db, key, actor)
    rows = db.execute("SELECT * FROM history WHERE ticket_id=? ORDER BY version", (key,))
    return {**ticket, **sla(ticket, now), "history": [dict(row) for row in rows]}


def inbox(db, user, state, now):
    query = "SELECT * FROM tickets WHERE 1=1"
    values = []
    if USERS[user][1] == "customer":
        query += " AND author=?"
        values.append(user)
    if state:
        query += " AND state=?"
        values.append(state)
    rows = db.execute(query + " ORDER BY id DESC", values)
    return [{**row, **sla(row, now)} for row in rows]


def create(db, actor, title, priority, message, now):
    require(USERS[actor][1] == "customer", 403, "role", "Only customers can create tickets.")
    key = db.execute("INSERT INTO tickets(title,priority,author,created_at) VALUES(?,?,?,?)",
                     (title, priority, actor, now)).lastrowid
    append_event(db, key, 1, actor, "create", message, now)
    return detail(db, key, actor, now)


def apply(db, key, actor, kind, version, message, now):
    ticket = fetch(db, key, actor)
    result = transition(ticket, actor, kind, version, now)
    db.execute("""UPDATE tickets SET assignee=:assignee, state=:state, version=:version,
                  first_response=:first_response WHERE id=:id""", result)
    append_event(db, key, result["version"], actor, kind, message, now)
    return detail(db, key, actor, now)
