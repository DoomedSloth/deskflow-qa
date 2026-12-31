"""Read-only workspace metrics. One SQLite read transaction spans all queries."""
import json
from typing import Literal

from pydantic import BaseModel

from .workspace import RESULTS, TRANSITIONS


class LatestRun(BaseModel):
    id: int
    name: str
    release: str
    created_at: int
    finished_at: int
    duration_seconds: int


class Defects(BaseModel):
    open: int
    critical: int
    by_severity: dict[str, int]
    by_status: dict[str, int]


class Activity(BaseModel):
    kind: Literal["started", "finished", "defect"]
    id: int
    title: str
    at: int
    status: str | None


class Item(BaseModel):
    case_id: int
    code: str
    title: str
    module: str
    version: int
    status: str
    run_id: int


class Release(BaseModel):
    release: str
    finished_at: int
    run_count: int
    counts: dict[str, int]
    items: list[Item]


class Snapshot(BaseModel):
    catalog: dict[str, int]
    active_runs: int
    latest_run: LatestRun | None
    defects: Defects
    activity: list[Activity]
    releases: list[Release]


def defects(db):
    statuses = dict.fromkeys(TRANSITIONS, 0)
    severity = dict.fromkeys(("critical", "high", "medium", "low"), 0)
    for status, level, count in db.execute("""
        SELECT status, severity, COUNT(*) FROM qa_defects GROUP BY status, severity
    """):
        statuses[status] += count
        if status != "closed":
            severity[level] += count
    return dict(open=sum(severity.values()), critical=severity["critical"],
                by_severity=severity, by_status=statuses)


def activity(db):
    rows = db.execute("""
        WITH events(kind, id, title, at, status, sequence) AS (
            SELECT 'started', id, name, created_at, NULL, 0 FROM qa_runs
            UNION ALL
            SELECT 'finished', id, name, finished_at, NULL, 1 FROM qa_runs WHERE finished_at IS NOT NULL
            UNION ALL
            SELECT 'defect', d.id, d.title, h.at, h.status, h.version
            FROM qa_history h JOIN qa_defects d ON d.id=h.defect_id
        )
        SELECT kind, id, title, at, status FROM events
        ORDER BY at DESC, id DESC, sequence DESC, kind LIMIT 8
    """)
    return [dict(row) for row in rows]


def releases(db):
    # Count every finished run, even when a later run supersedes every one of its results.
    groups = {}
    for release, finished in db.execute("""
        SELECT release, finished_at FROM qa_runs WHERE finished_at IS NOT NULL
        ORDER BY finished_at DESC, id DESC
    """):
        if release not in groups:
            groups[release] = dict(release=release, finished_at=finished, run_count=0,
                                   counts=dict.fromkeys(RESULTS[1:], 0), items=[])
        groups[release]["run_count"] += 1

    # Rank keys only. Load the frozen case body just for the winning result.
    rows = db.execute("""
        WITH ranked AS (
            SELECT r.release, i.run_id, i.case_id,
                   ROW_NUMBER() OVER (PARTITION BY r.release, i.case_id
                                      ORDER BY r.finished_at DESC, r.id DESC) AS position
            FROM qa_runs r JOIN qa_results i ON i.run_id=r.id
            WHERE r.finished_at IS NOT NULL
        )
        SELECT ranked.release, i.run_id, i.case_id, i.status, i.snapshot
        FROM ranked JOIN qa_results i USING(run_id,case_id)
        WHERE ranked.position=1 ORDER BY ranked.release, i.case_id
    """)
    for release, run_id, case_id, status, raw in rows:
        case = json.loads(raw)
        group = groups[release]
        group["counts"][status] += 1
        group["items"].append(dict(case_id=case_id, code=case["code"], title=case["title"],
                                   module=case["module"], version=case["version"],
                                   status=status, run_id=run_id))
    return list(groups.values())


def snapshot(db):
    catalog = db.execute("""
        SELECT COUNT(*) AS total, COUNT(NULLIF(trim(test),'')) AS linked FROM qa_cases
    """).fetchone()
    active = db.execute("SELECT COUNT(*) FROM qa_runs WHERE finished_at IS NULL").fetchone()[0]
    latest = db.execute("""
        SELECT id, name, release, created_at, finished_at, finished_at-created_at AS duration_seconds
        FROM qa_runs WHERE finished_at IS NOT NULL ORDER BY finished_at DESC, id DESC LIMIT 1
    """).fetchone()
    return dict(catalog=dict(catalog), active_runs=active, latest_run=dict(latest) if latest else None,
                defects=defects(db), activity=activity(db), releases=releases(db))
