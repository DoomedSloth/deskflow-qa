"""Create a GitHub Actions summary from the reports in each job's artifacts folder."""
import json
from pathlib import Path
from xml.etree import ElementTree as ET


def metrics(folder):
    def read(name):
        return json.loads((folder / name).read_text(encoding="utf-8"))

    if (folder / "pytest.xml").is_file():
        cases = ET.parse(folder / "pytest.xml").findall(".//testcase")
        passed = sum(not any(c.tag in {"failure", "error", "skipped"} for c in case)
                     for case in cases)
        yield "pytest", f"{passed} of {len(cases)} passed"
    if (folder / "coverage.json").is_file():
        totals = read("coverage.json")["totals"]
        yield "Lines covered in desk", f"{totals['covered_lines']} of {totals['num_statements']}"
        yield "Branches covered in desk", f"{totals['covered_branches']} of {totals['num_branches']}"
    if (folder / "baseline.xml").is_file():
        baseline = ET.parse(folder / "baseline.xml")
        failed = len(baseline.findall(".//failure"))
        count = len(baseline.findall(".//testcase"))
        yield "Seeded RC1 copy", f"Failures — {failed} of {count} (4 expected)"
    if (folder / "collection.json").is_file():
        yield "HTTPX collection", f"Requests verified — {len(read('collection.json'))}"
    if (folder / "browser.json").is_file():
        items = read("browser.json")["items"]
        passed = sum(item["status"] == "passed" for item in items)
        yield "Playwright", f"{passed} of {len(items)} passed"


def main():
    rows = list(metrics(Path(__file__).resolve().parents[1] / "artifacts"))
    if not rows:
        print("No reports found. Check the job log for details.")
        return
    print("### DeskFlow\n\n| Check | Result |\n|---|---|")
    for title, value in rows:
        print(f"| {title} | {value} |")


if __name__ == "__main__":
    main()
