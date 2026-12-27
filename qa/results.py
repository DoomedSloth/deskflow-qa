"""Validate the evidence shared by the runner, HTML report and CI summary."""
import json
from pathlib import Path
from xml.etree import ElementTree as ET

QA = Path(__file__).resolve().parent
INVALID = (OSError, ValueError, KeyError, TypeError, ET.ParseError)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def coverage_summary(row):
    for covered, total in (("covered_lines", "num_statements"), ("covered_branches", "num_branches")):
        if not (0 <= row[covered] <= row[total]):
            raise ValueError(f"Invalid {covered} count")
    if not 0 <= row["percent_covered"] <= 100:
        raise ValueError("Invalid coverage percentage")


def load(path):
    """Reject malformed data, retaining valid records of unsuccessful checks."""
    if path.suffix == ".xml":
        cases = ET.parse(path).findall(".//testcase")
        if not cases:
            raise ValueError("No test cases recorded")
        for case in cases:
            if not case.get("name"):
                raise ValueError("Missing testcase name")
            round(float(case.get("time", "0")) * 1000)
        return cases

    data = read(path)
    if path.name == "coverage.json":
        if not data["files"] or not data["totals"]["num_statements"]:
            raise ValueError("No coverage recorded")
        coverage_summary(data["totals"])
        for name in data["files"]:
            coverage_summary(data["files"][name]["summary"])
    elif path.name == "browser.json":
        if not data["status"] or not isinstance(data["items"], list) or not data["items"]:
            raise ValueError("No browser results")
        for item in data["items"]:
            if not all(item[key] for key in ("id", "title", "status")) or item["duration_ms"] < 0:
                raise ValueError("Incomplete browser result")
    elif path.name == "collection.json":
        if not isinstance(data, list) or not data:
            raise ValueError("No request results")
        for step in data:
            if not step["step"] or ("result" not in step and "status" not in step):
                raise ValueError("Incomplete request result")
    return data


def verify(path, data):
    if path.suffix == ".xml":
        failures = [case.get("name") for case in data if case.find("failure") is not None]
        expected = [d["test"] for d in read(QA / "defects.json")] if path.name == "baseline.xml" else []
        if sorted(failures) != sorted(expected) or any(
                case.find("error") is not None or case.find("skipped") is not None for case in data):
            raise ValueError("Unexpected failures, errors or skips in JUnit results")
    elif path.name == "browser.json":
        if data["status"] != "passed" or any(item["status"] != "passed" for item in data["items"]):
            raise ValueError("Playwright has failed or incomplete scenarios")
    elif path.name == "collection.json":
        expected = [item["name"] for item in read(QA / "DeskFlow.postman_collection.json")["item"]]
        if [row["step"] for row in data] != expected or any(
                row["result"] != "passed" or row["status"] != row["expected_status"]
                or row["actual"] != row["expected"] for row in data):
            raise ValueError("HTTPX collection contains failed or missing checks")
