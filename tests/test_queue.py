"""Verify queue visibility, search and pagination against the ordinary ticket API."""
import pytest

from desk import queue, storage

pytestmark = pytest.mark.api


@pytest.fixture
def search(client):
    def read(user="mark", expected=200, **filters):
        response = client.get("/api/queue", headers={"X-User": user}, params=filters)
        assert response.status_code == expected, response.text
        return response.json()

    return read


def ids(page):
    return [item["id"] for item in page["items"]]


@pytest.mark.smoke
def test_queue_visibility(search, create_ticket, act, clock):
    """Search and all four counters stay inside the current profile's queue."""
    own = act(create_ticket(), "claim")
    other = create_ticket(user="oleg", title="Invoice error", priority="urgent")
    clock.advance(901)
    assert search("ira", q="invoice") == {
        "items": [], "total": 0, "stats": {"total": 1, "new": 0, "working": 1, "overdue": 0}
    }
    assert ids(search("ira", q=f"#{other['id']}")) == []
    assert ids(search("oleg")) == [other["id"]]
    assert ids(search("ira")) == [own["id"]]
    assert search(state="working")["stats"] == {"total": 2, "new": 1, "working": 1, "overdue": 1}
    assert search("unknown", expected=401)["code"] == "profile"


def test_search_literals(search, create_ticket):
    """Case folding supports non-ASCII subjects and search punctuation stays literal."""
    create_ticket(title="Заказ на 10%_оплачен")
    create_ticket(title="Заказ на 100 оплачено")
    assert ids(search(q="   ЗАКАЗ  ")) == [2, 1]
    assert ids(search(q="%_")) == [1]
    assert ids(search(q=" #2 ")) == [2]
    assert ids(search(q="#" + "9" * 79)) == []
    assert ids(search(q="#not-a-number")) == []
    assert ids(search(q="    ")) == [2, 1]


def test_assignment_filters(search, create_ticket, act):
    """Agent scope follows a handoff, even while other filters are active."""
    first = act(create_ticket(priority="urgent"), "claim")
    act(create_ticket(priority="normal"), "claim")
    create_ticket(priority="urgent")
    filters = dict(scope="mine", priority="urgent", state="working", q="export", sla="pending")
    assert ids(search(**filters)) == [first["id"]]
    act(first, "transfer", target="nina")
    assert ids(search(**filters)) == []
    assert ids(search("nina", **filters)) == [first["id"]]
    assert ids(search(scope="unassigned")) == [3]
    for scope in ("mine", "unassigned"):
        assert search("ira", scope=scope, expected=403)["code"] == "role"


def test_queue_sla_matches_ticket_api(client, search, create_ticket, clock, act):
    """The queue SQL and ticket responses agree at and immediately after each deadline."""
    for priority in ("low", "normal", "urgent"):
        first, second, third = [create_ticket(priority=priority) for _ in range(3)]
        clock.value = first["deadline"]
        assert search(sla="pending")["total"] == 3
        assert search(sla="overdue")["total"] == 0
        act(act(first, "claim"), "reply", message="On time")
        clock.advance(1)
        act(act(second, "claim"), "reply", message="Late")
        all_rows = client.get("/api/tickets", headers={"X-User": "mark"}).json()
        for outcome in ("pending", "overdue", "late", "met"):
            matches = [ticket for ticket in all_rows if ticket["sla"] == outcome]
            assert search(sla=outcome)["items"] == matches
        # Answer the third ticket so the next round starts with no pending replies.
        act(act(third, "claim"), "reply", message="Follow-up")


def test_deadline_order_and_pagination(search, create_ticket, act):
    """Unanswered tickets sort by earliest deadline with newest ID breaking ties."""
    act(act(create_ticket(priority="urgent"), "claim"), "reply", message="Done")
    create_ticket(priority="normal")
    create_ticket(priority="urgent")
    create_ticket(priority="urgent")
    create_ticket(priority="low")
    assert ids(search()) == [5, 4, 3, 2, 1]
    pages = [search(sort="deadline", limit=2, offset=i) for i in (0, 2, 4, 6)]
    assert [ids(p) for p in pages] == [[4, 3], [2, 5], [1], []]
    assert all(p["total"] == 5 for p in pages)
    assert all("history" not in item and "due" not in item for p in pages for item in p["items"])


def test_default_page_size(search, create_ticket):
    """A long queue returns 25 summaries by default, keeping the full count."""
    for _ in range(26):
        create_ticket()
    result = search()
    assert len(result["items"]) == 25
    assert result["total"] == result["stats"]["total"] == 26
    assert ids(search(offset=25)) == [1]
    assert ids(search(limit=1, offset=0)) == [26]
    assert ids(search(limit=100)) == list(range(26, 0, -1))
    assert search(limit=100, offset=2**63 - 1) == {**result, "items": []}


def test_raw_queue_matches_inbox(db_path, clock, answered, create_ticket):
    """No internal SQL columns reach the page even before HTTP serialization."""
    create_ticket(user="oleg")
    with storage.connection(db_path) as db:
        for user in ("ira", "mark"):
            result = queue.page(db, user, queue.Filters(), clock())
            assert result["items"] == storage.inbox(db, user, None, clock())


def test_filtered_pagination(search, create_ticket, act, clock):
    """Apply all filters before offset and limit while keeping profile counters intact."""
    title = "A" * 80
    for _ in range(3):
        act(create_ticket(title=title, priority="urgent"), "claim")
    act(create_ticket(title=title, priority="urgent"), "claim", "nina")
    act(create_ticket(title=title), "claim")
    act(create_ticket(priority="urgent"), "claim")
    create_ticket(title=title, priority="urgent")
    clock.advance(901)
    filters = dict(q=title, scope="mine", state="working", priority="urgent", sla="overdue", limit=1)
    for offset, expected in enumerate(([3], [2], [1], [])):
        result = search(offset=offset, **filters)
        assert ids(result) == expected
        assert result["total"] == 3
        assert result["stats"] == {"total": 7, "new": 1, "working": 6, "overdue": 6}


@pytest.mark.parametrize("key,value", [
    ("limit", 0), ("limit", 101), ("offset", -1), ("offset", 2**63), ("q", "x" * 81),
    ("state", "open"), ("priority", "high"), ("sla", "done"), ("scope", "all"),
    ("sort", "title"), ("extra", 1),
])
def test_queue_validation(search, key, value):
    """Reject unsupported filters and invalid page bounds before executing SQL."""
    details = search(expected=422, **{key: value})["detail"]
    assert details[0]["loc"] == ["query", key]
