"""QA records. Each operation runs inside the caller's SQLite transaction."""
import csv
import json
from pathlib import Path

from . import storage
from .domain import require

MANUAL = Path(__file__).resolve().parents[1] / "qa" / "manual.csv"
RESULTS = ("pending", "passed", "failed", "blocked", "skipped")
TRANSITIONS = {
    "open": {"in_progress"}, "in_progress": {"fixed"}, "fixed": {"retest"},
    "retest": {"closed", "reopened"}, "reopened": {"in_progress"}, "closed": set(),
}
SCHEMA = (
    """CREATE TABLE IF NOT EXISTS qa_cases (
        id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, title TEXT NOT NULL, module TEXT NOT NULL,
        priority TEXT NOT NULL, pre TEXT NOT NULL, steps TEXT NOT NULL, expected TEXT NOT NULL,
        test TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1)""",
    """CREATE TABLE IF NOT EXISTS qa_runs (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, release TEXT NOT NULL, created_at INTEGER NOT NULL,
        finished_at INTEGER, version INTEGER NOT NULL DEFAULT 1)""",
    """CREATE TABLE IF NOT EXISTS qa_results (
        run_id INTEGER NOT NULL REFERENCES qa_runs, case_id INTEGER NOT NULL REFERENCES qa_cases,
        position INTEGER NOT NULL, snapshot TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
        notes TEXT NOT NULL DEFAULT '', PRIMARY KEY(run_id,case_id))""",
    """CREATE TABLE IF NOT EXISTS qa_defects (
        id INTEGER PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES qa_cases, run_id INTEGER,
        title TEXT NOT NULL, severity TEXT NOT NULL, priority TEXT NOT NULL, steps TEXT NOT NULL,
        expected TEXT NOT NULL, actual TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
        version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        UNIQUE(run_id,case_id), FOREIGN KEY(run_id,case_id) REFERENCES qa_results(run_id,case_id),
        CHECK ((source='run') = (run_id IS NOT NULL)))""",
    """CREATE TABLE IF NOT EXISTS qa_history (
        defect_id INTEGER NOT NULL REFERENCES qa_defects, status TEXT NOT NULL, note TEXT NOT NULL,
        at INTEGER NOT NULL, version INTEGER NOT NULL, PRIMARY KEY(defect_id,version))""",
)


def manual_cases():
    modules = [(6, "Ticket API"), (9, "Assignment"), (12, "First response SLA"),
               (18, "Ticket lifecycle"), (22, "Queue"), (29, "Collaboration"),
               (33, "Queue"), (36, "SQLite"), (45, "Queue"), (60, "Playground"),
               (75, "Workspace"), (91, "Analytics")]
    with MANUAL.open(encoding="utf-8-sig", newline="") as file:
        for row in csv.DictReader(file, delimiter=";"):
            number = int(row["id"][1:])
            module = next((name for end, name in modules if number <= end), "Studio")
            title = row["steps"].split(". ")[0].rstrip(".")[:160]
            yield {**row, "module": module, "title": title}


def initialize(path):
    with storage.connection(path, write=True) as db:
        for statement in SCHEMA:
            db.execute(statement)
        db.executemany("""INSERT INTO qa_cases(code,title,module,priority,pre,steps,expected,test)
                          VALUES(:id,:title,:module,:priority,:pre,:steps,:expected,:test)
                          ON CONFLICT(code) DO NOTHING""", manual_cases())


def one(db, sql, args):
    row = db.execute(sql, args).fetchone()
    require(row, 404, "missing", "Record not found.")
    return dict(row)


def check_version(row, version):
    require(row["version"] == version, 409, "stale", "This record has changed. Refresh and retry.")


def search(db, query):
    term = query.strip().casefold()
    require(term, 422, "invalid", "Enter a search term.")
    db.create_function("fold", 1, str.casefold, deterministic=True)
    queries = {
        "cases": """SELECT id,code,title FROM qa_cases WHERE instr(fold(code),:term)
                    OR instr(fold(title),:term) OR instr(fold(module),:term) OR '#'||id=:term""",
        "runs": """SELECT id,name FROM qa_runs WHERE instr(fold(name),:term)
                   OR instr(fold(release),:term) OR '#'||id=:term""",
        "defects": """SELECT d.id AS id,d.title FROM qa_defects d JOIN qa_cases c ON c.id=d.case_id
                      WHERE instr(fold(d.title),:term) OR instr(fold(c.code),:term) OR '#'||d.id=:term""",
    }
    return {group: [dict(row) for row in db.execute(sql + " ORDER BY id DESC LIMIT 5", {"term": term})]
            for group, sql in queries.items()}


def get_case(db, key):
    return one(db, "SELECT * FROM qa_cases WHERE id=?", (key,))


def add_case(db, data):
    # Reserve the three-digit range for Playground scenarios such as TC-042.
    number = db.execute("SELECT COUNT(*)+1001 FROM qa_cases WHERE code LIKE 'TC-%'").fetchone()[0]
    key = db.execute("""INSERT INTO qa_cases(code,title,module,priority,pre,steps,expected)
                        VALUES(:code,:title,:module,:priority,:pre,:steps,:expected)""",
                     dict(data, code=f"TC-{number:03d}")).lastrowid
    return get_case(db, key)


def edit_case(db, key, data):
    check_version(get_case(db, key), data["version"])
    db.execute("""UPDATE qa_cases SET title=:title,module=:module,priority=:priority,pre=:pre,
                  steps=:steps,expected=:expected,version=version+1 WHERE id=:id""", dict(data, id=key))
    return get_case(db, key)


def run_summaries(db, key=None):
    counts = ", ".join(f"SUM(i.status='{status}') AS {status}" for status in RESULTS)
    where = "" if key is None else "WHERE r.id=:key"
    rows = db.execute(f"""SELECT r.*, {counts} FROM qa_runs r JOIN qa_results i ON i.run_id=r.id
                          {where} GROUP BY r.id ORDER BY r.id DESC""", {"key": key})
    result = []
    for row in rows:
        run = dict(row)
        run["counts"] = {status: run.pop(status) for status in RESULTS}
        result.append(run)
    return result


def get_run(db, key):
    runs = run_summaries(db, key)
    require(runs, 404, "missing", "Run not found.")
    rows = db.execute("""SELECT snapshot,i.status,notes,d.id AS defect_id FROM qa_results i
                         LEFT JOIN qa_defects d USING(run_id,case_id)
                         WHERE i.run_id=? ORDER BY i.position""", (key,))
    return {**runs[0], "items": [{"case": json.loads(r["snapshot"]), "status": r["status"],
                                  "notes": r["notes"], "defect_id": r["defect_id"]} for r in rows]}


def add_run(db, data, now):
    ids = data.case_ids
    placeholders = ",".join("?" for _ in ids)
    cases = {r["id"]: dict(r) for r in db.execute(f"SELECT * FROM qa_cases WHERE id IN ({placeholders})", ids)}
    require(len(cases) == len(ids), 404, "missing", "A selected case no longer exists.")
    key = db.execute("INSERT INTO qa_runs(name,release,created_at) VALUES(?,?,?)",
                     (data.name, data.release, now)).lastrowid
    db.executemany("INSERT INTO qa_results(run_id,case_id,position,snapshot) VALUES(?,?,?,?)",
                   ((key, case, pos, json.dumps(cases[case], ensure_ascii=False)) for pos, case in enumerate(ids)))
    return get_run(db, key)


def open_run(db, key, version):
    row = one(db, "SELECT * FROM qa_runs WHERE id=?", (key,))
    check_version(row, version)
    require(row["finished_at"] is None, 409, "state", "This run is finished.")


def set_result(db, key, case, data):
    open_run(db, key, data.version)
    updated = db.execute("UPDATE qa_results SET status=?,notes=? WHERE run_id=? AND case_id=?",
                         (data.status, data.notes, key, case))
    require(updated.rowcount, 404, "missing", "This case is not in the run.")
    db.execute("UPDATE qa_runs SET version=version+1 WHERE id=?", (key,))
    return get_run(db, key)


def finish_run(db, key, version, now):
    open_run(db, key, version)
    pending = db.execute("SELECT 1 FROM qa_results WHERE run_id=? AND status='pending' LIMIT 1", (key,))
    require(not pending.fetchone(), 409, "state", "Record a result for every case before finishing.")
    db.execute("UPDATE qa_runs SET version=version+1,finished_at=? WHERE id=?", (now, key))
    return get_run(db, key)


DEFECTS = "SELECT d.*,c.code AS case_code FROM qa_defects d JOIN qa_cases c ON c.id=d.case_id"


def get_defect(db, key):
    row = one(db, DEFECTS + " WHERE d.id=?", (key,))
    history = db.execute("SELECT status,note,at,version FROM qa_history WHERE defect_id=? ORDER BY version", (key,))
    return {**row, "history": [dict(event) for event in history]}


def record_status(db, key, note):
    db.execute("""INSERT INTO qa_history(defect_id,status,note,at,version)
                  SELECT id,status,?,updated_at,version FROM qa_defects WHERE id=?""", (note, key))
    return get_defect(db, key)


def add_defect(db, data, now):
    get_case(db, data.case_id)
    if data.run_id is not None:
        pair = (data.run_id, data.case_id)
        item = one(db, "SELECT status FROM qa_results WHERE run_id=? AND case_id=?", pair)
        linked = db.execute("SELECT id FROM qa_defects WHERE run_id=? AND case_id=?", pair)
        require(not linked.fetchone(), 409, "duplicate", "A defect already exists for this result.")
        require(item["status"] == "failed", 409, "state", "Only failed results can be linked.")
    key = db.execute("""INSERT INTO qa_defects(title,case_id,run_id,severity,priority,steps,expected,
                        actual,source,created_at,updated_at)
                        VALUES(:title,:case_id,:run_id,:severity,:priority,:steps,:expected,
                               :actual,:source,:now,:now)""", dict(data.model_dump(), now=now)).lastrowid
    return record_status(db, key, "")


def change_defect(db, key, data, now):
    row = one(db, "SELECT version,status FROM qa_defects WHERE id=?", (key,))
    check_version(row, data.version)
    require(data.status in TRANSITIONS[row["status"]], 409, "state", "Invalid defect transition.")
    db.execute("UPDATE qa_defects SET status=?,updated_at=?,version=version+1 WHERE id=?", (data.status, now, key))
    return record_status(db, key, data.note)
