"""Build the test report. The default run only needs Python dependencies."""
import argparse
from datetime import datetime, timezone
from importlib.metadata import version
import json
from pathlib import Path
import platform
import subprocess
import sys
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts"


def run(*arguments):
    return subprocess.run([sys.executable,"-m",*arguments],cwd=ROOT).returncode


def anonymize(file):
    report = ET.parse(file)
    for suite in report.iter("testsuite"):
        suite.attrib.pop("hostname",None)
    report.write(file,encoding="utf-8",xml_declaration=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--baseline",action="store_true",help="Reproduce four seeded defects")
    parser.add_argument("--ui",action="store_true",help="Include Playwright tests (requires Node.js)")
    args = parser.parse_args()
    OUT.mkdir(exist_ok=True)
    metadata = dict(started=datetime.now(timezone.utc).isoformat(), python=platform.python_version(),
                    platform=platform.system(), packages={p:version(p) for p in (
                        "pytest","pytest-cov","fastapi","httpx","starlette","anyio","uvicorn","pydantic")},
                    baseline=args.baseline, ui=args.ui)
    if args.baseline:
        if run("qa.baseline"):
            return 2
        anonymize(OUT/"baseline.xml")
    result = run("pytest","-q","--cov=desk","--cov-branch","--cov-report=term-missing",
                 "--cov-report=json:artifacts/coverage.json","--junitxml=artifacts/pytest.xml")
    if result not in (0,1):
        return result
    anonymize(OUT/"pytest.xml")
    if args.ui and run("qa.browser"):
        return 2
    (OUT/"run.json").write_text(json.dumps(metadata,indent=2),encoding="utf-8")
    return run("qa.report") or result


if __name__=="__main__":
    raise SystemExit(main())
