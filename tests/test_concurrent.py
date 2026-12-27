"""Two threads send concurrent HTTP requests over the loopback interface."""
import threading
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest

from qa.live import serve

pytestmark = [pytest.mark.concurrency,pytest.mark.network]


@pytest.fixture
def live_url(app):
    with serve(app) as url:
        yield url


@pytest.mark.smoke
def test_parallel_claim(live_url, payload, query):
    """Only one agent can claim a new ticket."""
    with httpx.Client(base_url=live_url,trust_env=False,timeout=10) as http:
        barrier = threading.Barrier(2,timeout=8)
        def claim(actor):
            barrier.wait()
            result = http.post(f"/api/tickets/{key}/actions",headers={"X-User":actor},
                               json={"kind":"claim","version":1})
            return actor,result.status_code,result.json()
        with ThreadPoolExecutor(max_workers=2) as pool:
            for _ in range(25):
                created = http.post("/api/tickets",headers={"X-User":"ira"},json=payload)
                assert created.status_code == 201
                key = created.json()["id"]
                pair = sorted(pool.map(claim,("mark","nina")),key=lambda x:x[1])
                winner, loser = pair
                assert (winner[1],loser[1]) == (200,409)
                assert winner[2]["assignee"] == winner[0]
                assert loser[2]["code"] == "stale"
                assert query("SELECT assignee,version FROM tickets WHERE id=?",(key,)) == [(winner[0],2)]
                assert query("SELECT actor FROM history WHERE ticket_id=? AND kind='claim'",(key,)) == [(winner[0],)]
    assert query("SELECT count(*) FROM tickets WHERE state='working'") == [(25,)]


@pytest.mark.parametrize("pair", [
    (("mark", {"kind": "transfer", "target": "nina"}), ("mark", {"kind": "reply", "message": "Update"})),
    (("ira", {"kind": "comment", "message": "Still broken"}), ("mark", {"kind": "resolve"})),
], ids=["transfer-vs-reply", "comment-vs-resolve"])
def test_competing_actions(live_url, answered, query, pair):
    """Only one action can modify the ticket and append its event at this version."""
    key, version = answered["id"], answered["version"]
    barrier = threading.Barrier(2, timeout=8)
    with httpx.Client(base_url=live_url, trust_env=False, timeout=10) as http:
        def submit(action):
            user, body = action
            barrier.wait()
            return http.post(f"/api/tickets/{key}/actions", headers={"X-User": user},
                             json=body | {"version": version})

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(submit, pair))
        assert sorted(r.status_code for r in results) == [200, 409]
        index = 0 if results[0].status_code == 200 else 1
        assert results[1 - index].json()["code"] == "stale"
        user, action = pair[index]
        saved = http.get(f"/api/tickets/{key}", headers={"X-User": "ira"}).json()
        assert saved == results[index].json()
        assert saved["version"] == version + 1
        assert saved["assignee"] == action.get("target", "mark")
        assert saved["state"] == ("resolved" if action["kind"] == "resolve" else "working")
        assert query("SELECT actor,kind,message,target FROM history WHERE ticket_id=? AND version>?",
                     (key, version)) == [(user, action["kind"], action.get("message"), action.get("target"))]
