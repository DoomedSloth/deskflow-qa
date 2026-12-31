"""Create a separate fictional analytics workspace, never modify an existing file."""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory
from time import time

from desk import storage, workspace as qa
from desk.workspace_api import NewDefect, NewRun, Result, Transition

CASES = (1, 3, 7, 9, 10, 12, 14, 19, 21, 24, 27, 34, 41, 52, 65, 70)
FAILURES = ({1, 3, 7, 10, 14, 21}, {3, 9, 10, 19}, {1, 7, 10, 12, 24},
            {9, 14, 19}, {1, 9, 10, 21}, {3, 7, 10, 24})


def populate(db, now):
    ids = {int(code[1:]): key for key, code in db.execute("SELECT id,code FROM qa_cases WHERE code LIKE 'M%'")}

    def run(name, release, start, outcomes):
        data = NewRun(name="Demo · " + name, release=release, case_ids=[ids[n] for n in outcomes])
        row = qa.add_run(db, data, start)
        for number, status in outcomes.items():
            result = Result(version=row["version"], status=status, notes="")
            row = qa.set_result(db, row["id"], ids[number], result)
        return qa.finish_run(db, row["id"], row["version"], start + 75 * len(outcomes))

    for i, failed in enumerate(FAILURES):
        start = now - (6 - i) * 86400
        selected = CASES[:-1] if i < 5 else CASES[1:]
        outcomes = {n: "failed" if n in failed else "passed" for n in selected}
        outcomes[27] = "blocked"
        outcomes[34] = "skipped"
        latest = run(f"Regression 1.{i}", f"1.{i}", start, outcomes)
    run("Queue rerun", "1.5", now - 36000, {24: "passed", 27: "passed", 41: "blocked"})

    progression = ["in_progress", "fixed", "retest", "closed"]
    for index, (number, title, severity, steps) in enumerate([
        (24, "Transfer clears pending comment", "medium", 4),
        (10, "Deadline marked late", "high", 3),
        (7, "Both agents claim one ticket", "critical", 1),
        (3, "Blank message accepted", "medium", 0),
    ]):
        case = qa.get_case(db, ids[number])
        data = NewDefect(title="Demo · " + title, severity=severity, priority=case["priority"],
                         source="run", run_id=latest["id"], case_id=case["id"], steps=case["steps"],
                         expected=case["expected"], actual=title)
        at = now - 30000 + index * 6000
        bug = qa.add_defect(db, data, at)
        for version, status in enumerate(progression[:steps], 1):
            change = Transition(version=version, status=status, note="Demo · " + status)
            qa.change_defect(db, bug["id"], change, at + version * 900)
    qa.add_run(db, NewRun(name="Demo · Smoke", release="1.6", case_ids=[ids[3], ids[7]]), now - 600)


def create(path):
    if path.exists():
        raise FileExistsError(path)
    with TemporaryDirectory() as folder:
        db_path = Path(folder) / "demo.sqlite3"
        storage.initialize(db_path)
        qa.initialize(db_path)
        with storage.connection(db_path, write=True) as db:
            populate(db, int(time()))
        path.parent.mkdir(parents=True, exist_ok=True)
        # Exclusive creation also protects files created while the demo was being prepared.
        with path.open("xb") as target:
            target.write(db_path.read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    args = parser.parse_args()
    try:
        create(args.db)
    except FileExistsError:
        parser.error("Choose a new file. The existing database was not changed.")
    print(f'Created demo. Start with python start.py --db "{args.db}" and open /workspace#dashboard')


if __name__ == "__main__":
    main()
