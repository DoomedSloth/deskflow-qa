"""Build a standalone HTML report from JUnit XML and coverage JSON."""
import ast
import csv
from datetime import datetime
import json
from pathlib import Path
import sys
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / "qa"
GROUPS = {"test_sla":"Rules and SLA", "test_api":"REST API", "test_workflow":"Workflow and roles",
          "test_storage":"SQLite", "test_concurrent":"Concurrency", "test_demo":"Demo app"}


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def tests(path):
    functions = {}
    for file in (ROOT/"tests").glob("test_*.py"):
        tree = ast.parse(file.read_text(encoding="utf-8"))
        for func in tree.body:
            if isinstance(func,ast.FunctionDef):
                functions[(file.stem,func.name)] = ast.get_docstring(func) or func.name
    rows = []
    for case in ET.parse(path).iter("testcase"):
        module = case.get("classname").split(".")[-1]
        name = case.get("name")
        outcome = next((el for el in case if el.tag in {"failure","error","skipped"}),None)
        rows.append(dict(group=GROUPS.get(module,module),module=module,name=name,
                         title=functions.get((module,name.partition("[")[0]),name),
                         duration=round(float(case.get("time"))*1000),
                         status=outcome.tag if outcome is not None else "passed",
                         output=outcome.get("message","") if outcome is not None else ""))
    return rows


def main():
    folder = ROOT / (sys.argv[1] if len(sys.argv)>1 else "artifacts")
    run = read(folder/"run.json")
    coverage = read(folder/"coverage.json")
    rows = tests(folder/"pytest.xml")
    bugs = []
    if run["baseline"]:
        first = {t["name"]:t for t in tests(folder/"baseline.xml")}
        now = {t["name"]:t for t in rows}
        for issue in read(QA/"defects.json"):
            name = issue["test"]
            bugs.append(dict(**issue, previous=first[name]["output"],
                        fixed_ok=first[name]["status"]=="failure" and now[name]["status"]=="passed"))
    with (QA/"manual.csv").open("r",encoding="utf-8-sig",newline="") as stream:
        manual = list(csv.DictReader(stream,delimiter=";"))
    data = dict(run=run,date=datetime.fromisoformat(run["started"]).astimezone().strftime("%Y-%m-%d"),
                totals=coverage["totals"],coverage={name:item["summary"] for name,item in coverage["files"].items()},
                tests=rows,defects=bugs,manual=manual,
                ui=read(folder/"browser.json")["items"] if run["ui"] else [])
    raw = json.dumps(data,ensure_ascii=False).replace("<",r"\u003c")
    html = (QA/"template.html").read_text(encoding="utf-8").replace("__EVIDENCE__",raw)
    output=folder/"DeskFlow-QA.html"
    output.write_text(html,encoding="utf-8")
    print(output.name)


if __name__ == "__main__":
    main()
