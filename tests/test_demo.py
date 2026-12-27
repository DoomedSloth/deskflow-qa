from time import time
import pytest
from fastapi.testclient import TestClient

from start import build


@pytest.mark.api
def test_demo_restart_uses_wall_time_and_preserves_data(tmp_path):
    """Seed demo tickets once and use the server clock for new deadlines."""
    path = tmp_path / "demo.sqlite3"
    with TestClient(build(path, True)) as client:
        before = int(time())
        item = client.post("/api/tickets",headers={"X-User":"ira"},
                           json={"title":"New ticket","message":"Message","priority":"urgent"}).json()
        assert before <= item["created_at"] <= int(time())
        assert item["deadline"] == item["created_at"] + 900
    with TestClient(build(path, True)) as client:
        rows = client.get("/api/tickets",headers={"X-User":"nina"}).json()
        assert len(rows) == 5
        assert rows[0]["id"] == item["id"]
        assert rows[0]["sla"] == "pending"
