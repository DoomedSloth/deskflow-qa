"""Compare two local, unfiltered inbox requests. Run with python -m qa.benchmark."""
import json
import platform
import sqlite3
from importlib.metadata import version
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter_ns

import httpx

from desk import storage
from desk.api import create_app, now
from qa.live import serve

COUNT, SIZE = 6000, 25
CLOCK = 1_800_000_000
WARMUP, ROUNDS = 2, 10
PATHS = ("/api/tickets", f"/api/queue?limit={SIZE}")


def seed(path):
    """Create real histories in one transaction outside the timed requests."""
    with storage.connection(path, write=True) as db:
        for i in range(COUNT):
            user = ("ira", "oleg")[(i // 12) % 2]
            agent = ("mark", "nina")[(i // 24) % 2]
            priority = ("urgent", "normal", "low")[i % 3]
            created = CLOCK - 2000 - i
            row = storage.create(db, user, f"Report export {i + 1}", priority, "Help", created)
            stage = i % 4
            if stage >= 1:
                storage.apply(db, row["id"], agent, "claim", 1, None, created + 60)
            if stage >= 2:
                storage.apply(db, row["id"], agent, "reply", 2, "Fixed", created + 1200)
                storage.apply(db, row["id"], agent, "resolve", 3, None, created + 1300)
            if stage == 3:
                storage.apply(db, row["id"], user, "close", 4, None, created + 1400)


def measure(client):
    samples = {path: [] for path in PATHS}
    sizes = {}
    for i in range(WARMUP + ROUNDS):
        bodies = {}
        for path in (PATHS if i % 2 == 0 else PATHS[::-1]):
            start = perf_counter_ns()
            response = client.get(path)
            elapsed = perf_counter_ns() - start
            response.raise_for_status()
            sizes[path] = len(response.content)
            bodies[path] = response.json()
            if i >= WARMUP:
                samples[path].append(elapsed / 1_000_000)
        full, page = (bodies[path] for path in PATHS)
        shared = [{k: v for k, v in item.items() if k != "waiting_since"} for item in page["items"]]
        if len(full) != COUNT or page["total"] != COUNT or shared != full[:SIZE]:
            raise RuntimeError("The page does not match the first 25 ticket summaries.")
    return {
        path: {"items": count, "body_bytes": sizes[path], "median_ms": round(median(samples[path]), 3),
               "samples_ms": [round(value, 3) for value in samples[path]]}
        for path, count in zip(PATHS, (len(full), len(page["items"])))
    }


def main():
    with TemporaryDirectory() as folder:
        path = Path(folder) / "benchmark.sqlite3"
        app = create_app(path)
        app.dependency_overrides[now] = lambda: CLOCK
        seed(path)
        headers = {"X-User": "mark", "Accept-Encoding": "identity"}
        with serve(app) as url, httpx.Client(base_url=url, headers=headers, trust_env=False, timeout=30) as client:
            results = measure(client)
    print(json.dumps({
        "environment": {
            "os": platform.platform(), "machine": platform.machine(), "python": platform.python_version(),
            "sqlite": sqlite3.sqlite_version,
            **{name: version(name) for name in ("fastapi", "pydantic", "uvicorn", "httpx")},
        },
        "dataset": {"tickets": COUNT, "clock": CLOCK, "profile": "mark",
                    "mix": "Equal counts per state and priority, two customers and two agents, synthetic histories."},
        "method": {
            "warmups_per_path": WARMUP, "samples_per_path": ROUNDS,
            "transport": "One persistent HTTPX client, local Uvicorn over loopback, sequential alternating order.",
            "timing": "GET through full body read, excluding setup, client JSON parsing and equality checks.",
            "size": "Uncompressed response body in bytes, excluding headers.",
            "scope": "First page with counters versus full list. Warm reads only, no concurrent writes or UI.",
        },
        "results": results,
    }, indent=2))


if __name__ == "__main__":
    main()
