"""Short-lived, process-local practice sessions. The live ticket database is never opened here."""
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from operator import lt
from pathlib import Path
from secrets import choice, token_urlsafe
from tempfile import TemporaryDirectory
from threading import Lock
from time import monotonic
from typing import Literal, get_args

from . import domain, storage
from .domain import require

Mode = Literal["stable", "buggy", "challenge"]
Case = Literal["DF-01", "DF-02", "DF-03", "DF-04"]
CASES = get_args(Case)
START = int(datetime(2026, 1, 1, 10, tzinfo=timezone.utc).timestamp())


@dataclass(frozen=True)
class PracticeRules:
    """Apply selected training faults before persistence, preserving normal access and version checks."""
    defects: tuple[Case, ...]

    def sla(self, ticket, now):
        on_time = lt if "DF-01" in self.defects else domain.on_time
        return domain.sla(ticket, now, meets_deadline=on_time)

    def transition(self, ticket, actor, kind, version, now, *, target):
        def check_resolution(row):
            if "DF-02" in self.defects:
                require(row["assignee"] is not None, 409, "answer", "An assignee is required.")
            else:
                domain.require_answer(row)

        updated = domain.transition(ticket, actor, kind, version, now, target=target,
                                    check_resolution=check_resolution)
        if kind == "reply" and "DF-03" in self.defects:
            updated["first_response"] = now
        if kind == "reopen" and "DF-04" in self.defects:
            updated["assignee"] = None
        return updated


@dataclass
class Session:
    id: str
    mode: Mode
    folder: TemporaryDirectory
    rules: PracticeRules
    touched: float
    active: int = 0

    @property
    def path(self):
        return Path(self.folder.name) / "lab.sqlite3"

    def now(self, db):
        return db.execute("SELECT tick FROM lab").fetchone()[0]

    def snapshot(self, db):
        tick = self.now(db)
        row = db.execute("SELECT id, author FROM tickets").fetchone()
        ticket = storage.detail(db, row["id"], row["author"], tick, rules=self.rules) if row else None
        return {"id": self.id, "mode": self.mode, "now": tick, "ticket": ticket}

    def create_ticket(self, db, user, data):
        require(not db.execute("SELECT 1 FROM tickets").fetchone(), 409, "exists",
                "Reset the lab before creating another ticket.")
        # Never reuse a key after reset: delayed actions must address the old ticket.
        tick, key = db.execute("SELECT tick, next_id FROM lab").fetchone()
        db.execute("UPDATE lab SET next_id=next_id+1")
        return storage.create(db, user, data.title, data.priority, data.message, tick, key=key)

    def check(self, db, case_id):
        require(self.mode == "challenge", 409, "mode", "Choose Challenge to check an answer.")
        changed = db.execute("UPDATE lab SET checked=1 WHERE checked=0")
        require(changed.rowcount, 409, "checked", "This challenge has already been checked.")
        defect, = self.rules.defects
        return {"correct": case_id == defect, "defect": defect}


class Sessions:
    """Lock the registry only for lifecycle changes. SQLite serializes competing writes."""
    limit = 32
    ttl = 1800

    def __init__(self):
        self._lock = Lock()
        self._sessions = {}

    def _expire(self):
        now = monotonic()
        for key, session in list(self._sessions.items()):
            if not session.active and now - session.touched >= self.ttl:
                self._sessions.pop(key).folder.cleanup()

    def create(self, mode):
        with self._lock:
            self._expire()
            require(len(self._sessions) < self.limit, 429, "capacity", "Close a lab session and retry.")
            defects = (choice(CASES),) if mode == "challenge" else CASES if mode == "buggy" else ()
            session = Session(token_urlsafe(24), mode, TemporaryDirectory(prefix="deskflow-lab-"),
                              PracticeRules(defects), monotonic())
            storage.initialize(session.path)
            with storage.connection(session.path, write=True) as db:
                db.execute("CREATE TABLE lab(tick INTEGER NOT NULL, checked INTEGER NOT NULL, next_id INTEGER NOT NULL)")
                db.execute("INSERT INTO lab VALUES (?,0,1)", (START,))
                result = session.snapshot(db)
            self._sessions[session.id] = session
            return result

    def _lookup(self, key):
        self._expire()
        require(key in self._sessions, 404, "session", "Lab session not found or expired.")
        return self._sessions[key]

    @contextmanager
    def use(self, key):
        with self._lock:
            session = self._lookup(key)
            session.active += 1
        try:
            yield session
        finally:
            with self._lock:
                session.active -= 1
                session.touched = monotonic()

    def delete(self, key):
        with self._lock:
            session = self._lookup(key)
            require(not session.active, 409, "busy", "Wait for the current request to finish.")
            self._sessions.pop(key).folder.cleanup()

    def close(self):
        with self._lock:
            for key, session in list(self._sessions.items()):
                if not session.active:
                    self._sessions.pop(key).folder.cleanup()
