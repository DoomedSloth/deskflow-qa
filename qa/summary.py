"""Create a GitHub Actions summary from the reports in each job's artifacts folder."""
from pathlib import Path
from qa.results import INVALID, load


def metrics(folder):
    reports = {}
    for name in ("run.json", "pytest.xml", "coverage.json", "baseline.xml", "collection.json", "browser.json"):
        if (folder / name).is_file():
            try:
                reports[name] = load(folder / name)
            except INVALID as exc:
                yield name, f"Invalid result — {exc}"
    if "run.json" in reports:
        for name, stage in reports["run.json"].get("stages", {}).items():
            if stage["status"] != "not requested":
                yield f"Stage · {name}", f"{stage['status']} ({stage['duration_ms']} ms)"
        links = reports["run.json"].get("links")
        if links:
            yield "Manual case links", (f"{links['matched']} of {links['cases']} matched, "
                                        f"{links['not_run']} not run, {len(links['errors'])} link errors")
            for error in links["errors"]:
                yield "Invalid link", error
    if "pytest.xml" in reports:
        cases = reports["pytest.xml"]
        passed = sum(not any(c.tag in {"failure", "error", "skipped"} for c in case)
                     for case in cases)
        yield "pytest", f"{passed} of {len(cases)} passed"
    if "coverage.json" in reports:
        totals = reports["coverage.json"]["totals"]
        yield "Lines covered in desk", f"{totals['covered_lines']} of {totals['num_statements']}"
        yield "Branches covered in desk", f"{totals['covered_branches']} of {totals['num_branches']}"
    if "baseline.xml" in reports:
        baseline = reports["baseline.xml"]
        failed = sum(case.find("failure") is not None for case in baseline)
        count = len(baseline)
        yield "Seeded RC1 copy", f"Failures — {failed} of {count} (4 expected)"
    if "collection.json" in reports:
        rows = reports["collection.json"]
        passed = sum(row.get("result", "passed") == "passed" for row in rows)
        yield "HTTPX collection", f"{passed} of {len(rows)} passed"
    if "browser.json" in reports:
        items = reports["browser.json"]["items"]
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
