"""Replay status and field checks with HTTPX. Use Postman or Newman for JavaScript."""
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory

import httpx

from desk.api import create_app
from qa.live import serve

ROOT = Path(__file__).resolve().parents[1]


def verify(client, item, row, key):
    req = item["request"]
    js = "\n".join(item["event"][0]["script"]["exec"])
    status, = re.findall(r"\.status\((\d+)\)", js)
    (field, value), = re.findall(r"pm.expect\(data\.([\w.]+)\)\.to\.eql\((.+?)\)\);", js)
    path = req["url"].removeprefix("{{base}}").replace("{{id}}", key)
    row.update(method=req["method"], path=path, expected_status=int(status),
               field=field, expected=json.loads(value))
    headers = {h["key"]: h["value"] for h in req["header"]}
    response = client.request(req["method"], path, headers=headers,
                              content=req.get("body", {}).get("raw", "").encode())
    row["status"] = response.status_code
    if row["status"] != row["expected_status"]:
        raise AssertionError(f"Expected HTTP {status}, got {response.status_code}")
    data = actual = response.json()
    for part in field.split("."):
        actual = len(actual) if part == "length" else actual[part]
    row["actual"] = actual
    if actual != row["expected"] or type(actual) is not type(row["expected"]):
        raise AssertionError(f"{field}: expected {value}, got {actual!r}")
    return str(data["id"]) if response.status_code == 201 else key


def main():
    output = ROOT / "artifacts/collection.json"
    output.parent.mkdir(exist_ok=True)
    output.unlink(missing_ok=True)
    items = json.loads((ROOT / "qa/DeskFlow.postman_collection.json").read_text(encoding="utf-8"))["item"]
    if not items:
        raise ValueError("No API requests in collection")
    results = [dict(step=item["name"], result="blocked") for item in items]
    with TemporaryDirectory() as td, serve(create_app(Path(td) / "test.db")) as url, \
            httpx.Client(base_url=url, trust_env=False, timeout=10) as client:
        key = ""
        try:
            for item, row in zip(items, results):
                key = verify(client, item, row, key)
                row["result"] = "passed"
        except Exception as exc:
            row.update(result="failed", error=f"{type(exc).__name__}: {exc}")
            raise
        finally:
            output.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
    print("Verified HTTP requests:", len(results))


if __name__ == "__main__":
    main()
