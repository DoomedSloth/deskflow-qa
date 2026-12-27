"""Start Playwright or serve an isolated demo for one browser test."""
import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory


def main():
    if sys.argv[1:] == ["--serve"]:
        from start import build
        from qa.live import serve

        with TemporaryDirectory() as tmp, serve(build(Path(tmp) / "demo.db", True)) as url:
            print(url, flush=True)
            sys.stdin.readline()  # The Playwright fixture closes stdin after each test.
        return 0

    root = Path(__file__).resolve().parents[1]
    command = ("require('node:path').join(require('node:path').dirname("
               "require.resolve('playwright/package.json')), 'cli.js')")
    cli = subprocess.check_output(["node", "-p", command], cwd=root, text=True).strip()
    env = dict(os.environ, QA_PYTHON=sys.executable)
    return subprocess.call(["node", cli, "test", *sys.argv[1:]], cwd=root, env=env)


if __name__ == "__main__":
    raise SystemExit(main())
