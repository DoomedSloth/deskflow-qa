"""Run independent checks and publish a report even when a stage fails."""
import argparse
from datetime import datetime, timezone
from importlib.metadata import version
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
from time import monotonic
from xml.etree import ElementTree as ET

from qa import report
from qa.results import INVALID, load, verify

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts"
FILES = {"baseline": ["baseline.xml"], "pytest": ["pytest.xml", "coverage.json"],
         "collection": ["collection.json"], "ui": ["browser.json"]}


def run(*arguments):
    return subprocess.run([sys.executable, "-m", *arguments], cwd=ROOT).returncode


def validate(file):
    if file.suffix == ".xml":
        report = ET.parse(file)
        for suite in report.iter("testsuite"):
            suite.attrib.pop("hostname", None)
        report.write(file, encoding="utf-8", xml_declaration=True)
    verify(file, load(file))


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--baseline", action="store_true", help="Reproduce four seeded defects")
    parser.add_argument("--collection", action="store_true", help="Replay API requests with HTTPX")
    parser.add_argument("--ui", action="store_true", help="Include Playwright tests (requires Node.js)")
    args = parser.parse_args(argv)
    OUT.mkdir(exist_ok=True)
    generated = [filename for group in FILES.values() for filename in group]
    for name in ["DeskFlow-QA.html", "run.json", *generated]:
        (OUT / name).unlink(missing_ok=True)

    stages = {}
    metadata = dict(started=datetime.now(timezone.utc).isoformat(), python=platform.python_version(),
                    platform=platform.system(), packages={p: version(p) for p in (
                        "pytest", "pytest-cov", "fastapi", "httpx", "starlette", "anyio", "uvicorn", "pydantic")},
                    stages=stages, **vars(args))
    commands = {
        "baseline": ["qa.baseline"],
        "pytest": ["pytest", "-q", "--cov=desk", "--cov-branch", "--cov-report=term-missing",
                   "--cov-report=json:artifacts/coverage.json", "--junitxml=artifacts/pytest.xml"],
        "collection": ["qa.collection"],
        "ui": ["qa.browser"],
    }
    result = 0
    for name, command in commands.items():
        if name != "pytest" and not getattr(args, name):
            stages[name] = {"status": "not requested"}
            continue
        start = monotonic()
        code = run(*command)
        stage = stages[name] = dict(status="failed" if code else "passed", exit_code=code,
                                    duration_ms=round((monotonic() - start) * 1000))
        for filename in FILES[name]:
            try:
                validate(OUT / filename)
            except INVALID as exc:
                stage["status"] = "failed"
                stage.setdefault("errors", []).append(f"{filename}: {exc}")
                print(f"{filename}: {exc}", file=sys.stderr)
                code = code or 2
        result = result or code
    # A filtered pytest run cannot establish that an absent test was deleted.
    metadata["link_sources"] = [name for name in ("pytest", "ui")
                                if stages[name]["status"] == "passed"
                                and (name == "ui" or not os.getenv("PYTEST_ADDOPTS"))]
    metadata["finished"] = datetime.now(timezone.utc).isoformat()
    data = report.build(OUT, metadata)
    (OUT / "run.json").write_text(json.dumps(data["run"], indent=2), encoding="utf-8")
    return report.render(OUT, data) or result


if __name__ == "__main__":
    raise SystemExit(main())
