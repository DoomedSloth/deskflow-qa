"""Run eight browser scenarios against isolated demo servers."""
import os
import subprocess
import sys
from contextlib import ExitStack
from tempfile import TemporaryDirectory
from pathlib import Path

from start import build
from qa.live import serve


def main():
    root = Path(__file__).resolve().parents[1]
    command = "require('node:path').join(require('node:path').dirname(require.resolve('playwright/package.json')),'cli.js')"
    cli = subprocess.check_output(["node","-p",command],cwd=root,text=True).strip()
    with TemporaryDirectory() as tmp, ExitStack() as stack:
        urls = [stack.enter_context(serve(build(Path(tmp)/f"{n}.db",True))) for n in range(8)]
        env = dict(os.environ, QA_TEST_URL=urls[0], QA_URLS=",".join(urls))
        return subprocess.call(["node",cli,"test",*sys.argv[1:]],cwd=root,env=env)


if __name__ == "__main__":
    raise SystemExit(main())
