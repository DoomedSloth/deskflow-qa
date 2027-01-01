"""Build a standalone HTML report from JUnit XML and coverage JSON."""
import ast
from collections import Counter, defaultdict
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
          "test_reporting":"QA reports", "test_playground":"QA Playground",
          "test_workspace":"QA Workspace", "test_analytics":"Release analytics",
          "test_studio":"API Studio and SQL Inspector"}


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


def trace_cases(cases, rows, browser, complete):
    """Match manual references to observed results. Many cases may share one test."""
    groups = defaultdict(list)
    for row in rows:
        groups[row["name"].partition("[")[0]].append(row)
    for item in browser:
        groups[item["id"]].append(item)
    counts = Counter((case.get("id") or "").strip() for case in cases)
    errors = [] if cases else ["manual.csv contains no cases"]
    for line, case in enumerate(cases, 2):
        key = (case.get("id") or "").strip()
        target = (case.get("test") or "").strip()
        case.update(id=key, test=target)
        matches = groups.get(target, [])
        source = "ui" if target.startswith("U") else "pytest"
        problem = None
        if not key:
            problem = "missing case ID"
        elif counts[key] > 1:
            problem = f"duplicate case ID {key}"
        elif not target:
            problem = "missing automated test reference"
        elif not matches and source in complete:
            problem = f"no {source} result for {target}"
        elif len({r.get("module") for r in matches}) > 1 or len({r.get("name") for r in matches}) != len(matches):
            problem = f"ambiguous or duplicate result for {target}"
        outcome = "not run"
        if problem:
            outcome = "invalid link"
            errors.append(f"manual.csv line {line} ({key or '?'}): {problem}")
        elif matches:
            statuses = {r["status"] for r in matches}
            if statuses == {"passed"}:
                outcome = "passed"
            elif statuses <= {"passed", "skipped"}:
                outcome = "skipped"
            else:
                outcome = "failed"
        case.update(source=source, status=outcome, problem=problem,
                    passed=sum(r["status"] == "passed" for r in matches), total=len(matches))
    return errors


def build(folder, run=None):
    if run is None:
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
    ui = evidence("ui", "browser.json", {}).get("items", []) if run["ui"] else []
    errors = trace_cases(manual, rows, ui, run.get("link_sources", []))
    run["links"] = dict(matched=sum(bool(c["total"] and not c["problem"]) for c in manual),
                        cases=len(manual), errors=errors,
                        not_run=sum(c["status"] == "not run" for c in manual))
    data = dict(run=run,date=datetime.fromisoformat(run["started"]).astimezone().strftime("%Y-%m-%d"),
                totals=coverage.get("totals", {}),coverage={name:item["summary"] for name,item in coverage.get("files", {}).items()},
                tests=rows,defects=bugs,manual=manual,
                collection=evidence("collection", "collection.json", []) if run.get("collection") else [],
                ui=ui)
    return data


def render(folder, data):
    raw = json.dumps(data,ensure_ascii=False).replace("<",r"\u003c")
    html = (QA/"template.html").read_text(encoding="utf-8").replace("__EVIDENCE__",raw)
    output=folder/"DeskFlow-QA.html"
    output.write_text(html,encoding="utf-8")
    print(output.name)
    for error in data["run"]["links"]["errors"]:
        print(error, file=sys.stderr)
    return 2 if data["run"]["links"]["errors"] else 0


if __name__ == "__main__":
    folder = ROOT / (sys.argv[1] if len(sys.argv)>1 else "artifacts")
    raise SystemExit(render(folder, build(folder)))
