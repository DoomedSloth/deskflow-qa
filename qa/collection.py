"""Replay HTTP requests and check response fields. Use Postman or Newman to run the JavaScript assertions."""
from pathlib import Path
import json
import re
from tempfile import TemporaryDirectory
import httpx

from desk.api import create_app
from qa.live import serve

ROOT = Path(__file__).resolve().parents[1]


def main():
    collection = json.loads((ROOT/"qa/DeskFlow.postman_collection.json").read_text(encoding="utf-8"))
    results = []
    with TemporaryDirectory() as td, serve(create_app(Path(td)/"test.db")) as url, \
            httpx.Client(base_url=url, trust_env=False, timeout=10) as client:
        key = ""
        for item in collection["item"]:
            req = item["request"]
            js = "\n".join(item["event"][0]["script"]["exec"])
            status = int(re.search(r"\.status\((\d+)\)",js)[1])
            field, value = re.search(r"pm.expect\(data\.([\w.]+)\)\.to\.eql\((.+?)\)\);",js).groups()
            path = req["url"].removeprefix("{{base}}").replace("{{id}}",key)
            headers = {h["key"]:h["value"] for h in req["header"]}
            response = client.request(req["method"],path,headers=headers,
                                      content=req.get("body",{}).get("raw","").encode())
            data = response.json()
            if response.status_code!=status:
                raise AssertionError((path,status,response.status_code,data))
            if status==201:
                key=str(data["id"])
            actual=data
            for part in field.split("."):
                actual=len(actual) if part=="length" else actual[part]
            if actual!=json.loads(value):
                raise AssertionError((path,field,actual,value))
            results.append(dict(step=item["name"],status=status,field=field,actual=actual))
    output = ROOT/"artifacts/collection.json"
    output.parent.mkdir(exist_ok=True)
    output.write_text(json.dumps(results,indent=2,ensure_ascii=False),encoding="utf-8")
    print("Verified HTTP requests:",len(results))


if __name__=="__main__":
    main()
