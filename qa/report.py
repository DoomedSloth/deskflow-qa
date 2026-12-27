"""Build a standalone HTML report from JUnit XML and coverage JSON."""
import ast
import csv
from datetime import datetime
import json
from pathlib import Path
import sys
from qa.results import INVALID, load, read, verify

ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / "qa"
GROUPS = {"test_sla":"Rules and SLA", "test_api":"REST API", "test_workflow":"Workflow and roles",
          "test_storage":"SQLite", "test_concurrent":"Concurrency", "test_demo":"Demo app",
          "test_queue":"Queue search", "test_collaboration":"Handoffs and comments",
          "test_reporting":"QA reports"}


def tests(cases):
    functions = {}
    for file in (ROOT/"tests").glob("test_*.py"):
        try:
            tree = ast.parse(file.read_text(encoding="utf-8"))
        except SyntaxError:
            continue
        for func in tree.body:
            if isinstance(func,ast.FunctionDef):
                functions[(file.stem,func.name)] = ast.get_docstring(func) or func.name
    rows = []
    for case in cases:
        module = case.get("classname", "pytest").split(".")[-1]
        name = case.get("name")
        outcome = next((el for el in case if el.tag in {"failure","error","skipped"}),None)
        rows.append(dict(group=GROUPS.get(module,module),module=module,name=name,
                         title=functions.get((module,name.partition("[")[0]),name),
                         duration=round(float(case.get("time", "0"))*1000),
                         status=outcome.tag if outcome is not None else "passed",
                         output=outcome.get("message","") if outcome is not None else ""))
    return rows


def build(folder):
    run = read(folder/"run.json")

    def evidence(stage, name, default):
        path = folder / name
        state = run.get("stages", {}).get(stage)
        result = default
        try:
            result = load(path)
            if state is not None:
                verify(path, result)
        except INVALID as exc:
            if state is not None:
                state["status"] = "failed"
                message = f"{name}: {exc}"
                errors = state.setdefault("errors", [])
                if message not in errors:
                    errors.append(message)
        return result

    coverage = evidence("pytest", "coverage.json", {})
    rows = tests(evidence("pytest", "pytest.xml", []))
    bugs = []
    if run["baseline"]:
        first = {t["name"]:t for t in tests(evidence("baseline", "baseline.xml", []))}
        now = {t["name"]:t for t in rows}
        for issue in read(QA/"defects.json"):
            name = issue["test"]
            bugs.append(dict(**issue, previous=first.get(name, {}).get("output") or "No failure recorded",
                        fixed_ok=first.get(name, {}).get("status")=="failure" and now.get(name, {}).get("status")=="passed"))
    with (QA/"manual.csv").open("r",encoding="utf-8-sig",newline="") as stream:
        manual = list(csv.DictReader(stream,delimiter=";"))
    data = dict(run=run,date=datetime.fromisoformat(run["started"]).astimezone().strftime("%Y-%m-%d"),
                totals=coverage.get("totals", {}),coverage={name:item["summary"] for name,item in coverage.get("files", {}).items()},
                tests=rows,defects=bugs,manual=manual,
                collection=evidence("collection", "collection.json", []) if run.get("collection") else [],
                ui=evidence("ui", "browser.json", {}).get("items", []) if run["ui"] else [])
    return data


def main():
    folder = ROOT / (sys.argv[1] if len(sys.argv)>1 else "artifacts")
    data = build(folder)
    raw = json.dumps(data,ensure_ascii=False).replace("<",r"\u003c")
    html = (QA/"template.html").read_text(encoding="utf-8").replace("__EVIDENCE__",raw)
    output=folder/"DeskFlow-QA.html"
    output.write_text(html,encoding="utf-8")
    print(output.name)


if __name__ == "__main__":
    main()
