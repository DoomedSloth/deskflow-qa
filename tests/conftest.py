"""Shared fixtures. Each test has its own tmp_path and app instance."""
from contextlib import closing
from dataclasses import dataclass
import sqlite3

import pytest
from fastapi.testclient import TestClient

from desk.api import create_app, now


@dataclass
class FakeClock:
    value: int = 1_800_000_000

    def __call__(self):
        return self.value

    def advance(self, seconds):
        self.value += seconds


@pytest.fixture
def clock():
    return FakeClock()


@pytest.fixture
def db_path(tmp_path):
    return tmp_path / "test.sqlite3"


@pytest.fixture
def app(db_path, clock):
    service = create_app(db_path)
    service.dependency_overrides[now] = clock
    yield service
    service.dependency_overrides.clear()


@pytest.fixture
def client(app):
    with TestClient(app) as session:
        yield session


@pytest.fixture
def payload():
    return {"title": "Export failed", "message": "The report will not download.", "priority": "normal"}


@pytest.fixture
def create_ticket(client, payload):
    """Create test data through the public API."""
    def factory(user="ira", **changes):
        response = client.post("/api/tickets", headers={"X-User":user}, json=payload | changes)
        assert response.status_code == 201, response.text
        return response.json()
    return factory


@pytest.fixture
def ticket(create_ticket):
    return create_ticket()


@pytest.fixture
def act(client):
    def execute(ticket, kind, user="mark", expected=200, **extra):
        data = {"kind":kind, "version":ticket["version"]} | extra
        result = client.post(f"/api/tickets/{ticket['id']}/actions",
                             headers={"X-User":user}, json=data)
        assert result.status_code == expected, result.text
        return result.json()
    return execute


@pytest.fixture
def assigned(ticket, act):
    return act(ticket, "claim")


@pytest.fixture
def answered(assigned, act):
    return act(assigned, "reply", message="We fixed the export. Please try again.")


@pytest.fixture
def resolved(answered, act):
    return act(answered, "resolve")


@pytest.fixture
def query(db_path):
    def select(sql, values=()):
        with closing(sqlite3.connect(db_path)) as db:
            return db.execute(sql, values).fetchall()
    return select
