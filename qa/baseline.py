"""Reproduce four seeded defects in a temporary copy of the app."""
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]


def main():
    issues = json.loads((ROOT / "qa/defects.json").read_text(encoding="utf-8"))
    report = ROOT / "artifacts/baseline.xml"
    report.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as td:
        folder = Path(td)
        for sub in ("tests","desk","qa"):
            shutil.copytree(ROOT / sub, folder / sub, ignore=shutil.ignore_patterns("__pycache__"))
        for name in ("pytest.ini","start.py"):
            shutil.copyfile(ROOT / name, folder / name)
        module = folder / "desk/domain.py"
        code = module.read_text(encoding="utf-8")
        for issue in issues:
            if code.count(issue["fixed"]) != 1:
                raise RuntimeError("Source fragment no longer matches " + issue["id"])
            code = code.replace(issue["fixed"],issue["baseline"])
        module.write_text(code, encoding="utf-8")
        result = subprocess.run(
            [sys.executable, "-m", "pytest", "-q", "-m", "regression",
             "--tb=short", "--junitxml=baseline.xml"],
            cwd=folder, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )
        if not (folder/"baseline.xml").exists():
            print(result.stdout)
            return 2
        shutil.copyfile(folder/"baseline.xml",report)
    root = ET.parse(report)
    failures = {node.get("name") for node in root.iter("testcase") if node.find("failure") is not None}
    expected = {issue["test"] for issue in issues}
    matches = (result.returncode == 1 and failures == expected
               and len(root.findall(".//failure")) == len(expected)
               and root.find(".//error") is None and root.find(".//skipped") is None)
    if not matches:
        print(result.stdout)
        print("Unexpected RC1 outcome. Expected failures:", sorted(expected))
        return 1
    print(f"RC1: reproduced all {len(expected)} expected defects on a temporary copy.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
