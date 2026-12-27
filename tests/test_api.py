"""REST contract, invalid inputs, and queue filters."""
import pytest

pytestmark = pytest.mark.api


@pytest.mark.smoke
def test_catalog_and_schema(client):
    """The catalog exposes roles and deadlines, and OpenAPI describes ticket actions."""
    assert client.get("/").status_code == 200
    catalog = client.get("/api/catalog").json()
    assert catalog["limits"] == {"urgent":15,"normal":60,"low":240}
    assert catalog["users"]["nina"][1] == "agent"
    schema = client.get("/openapi.json").json()
    assert "post" in schema["paths"]["/api/tickets/{key}/actions"]


@pytest.mark.smoke
def test_create_and_fetch(ticket, clock, client):
    """A new ticket includes the creation event and first response deadline."""
    assert ticket["state"] == "new"
    assert ticket["version"] == 1
    assert ticket["first_response"] is None
    assert ticket["deadline"] == clock()+3600
    assert ticket["history"][0]["kind"] == "create"
    response = client.get(f"/api/tickets/{ticket['id']}",headers={"X-User":"ira"})
    assert response.status_code == 200
    assert response.json() == ticket


@pytest.mark.parametrize("profile", [None,"unknown"], ids=["missing","unknown"])
def test_unknown_profile(client, profile):
    """The API rejects missing and unknown profiles."""
    response = client.get("/api/tickets", headers={"X-User":profile} if profile else {})
    assert response.status_code == 401
    assert response.json()["code"] == "profile"


@pytest.mark.parametrize("key,value,status", [
    ("title","xx",422), ("title","xxx",201), ("title","a"*80,201), ("title","a"*81,422),
    ("title","    ",422), ("message"," ",422), ("message","a",201),
    ("message","b"*1000,201), ("message","c"*1001,422), ("priority","critical",422),
    ("extra",1,422), ("message",False,422),
],ids=["title-short","title-min","title-max","title-long","whitespace","empty-text","text-min",
       "text-max","text-long","unknown-priority","extra-field","boolean-text"])
def test_input_limits(client, payload, key, value, status):
    """Validate field lengths, types, and unexpected properties."""
    result = client.post("/api/tickets",headers={"X-User":"ira"},json=payload | {key:value})
    assert result.status_code == status
    if status == 422:
        assert result.json()["detail"][0]["loc"][-1] == key
        assert client.get("/api/tickets",headers={"X-User":"ira"}).json() == []


def test_trim_fields(create_ticket):
    """Trim whitespace around the title and message."""
    created = create_ticket(title="  Subject  ",message="  Message  ")
    assert (created["title"],created["history"][0]["message"]) == ("Subject","Message")


@pytest.mark.parametrize("user", ["mark","nina"])
def test_agents_cannot_create(client, payload, user):
    """Agents cannot submit tickets on behalf of customers."""
    response = client.post("/api/tickets",headers={"X-User":user},json=payload)
    assert response.status_code == 403
    assert response.json()["code"] == "role"


@pytest.mark.parametrize("key,status", [(0,422),(-1,422),(891,404),("abc",422),(2**63,422)])
def test_bad_ids(client, key, status):
    """Invalid ticket IDs and missing tickets return different status codes."""
    assert client.get(f"/api/tickets/{key}",headers={"X-User":"ira"}).status_code == status


def test_lists_and_filters(client, create_ticket, act):
    """Customers see their own tickets. Agents can filter the entire queue."""
    mine = create_ticket()
    other = create_ticket(user="oleg")
    act(mine,"claim")
    def ids(who, **params):
        res = client.get("/api/tickets",params=params,headers={"X-User":who})
        assert res.status_code == 200
        assert all("history" not in row for row in res.json())
        return [r["id"] for r in res.json()]
    assert ids("ira") == [mine["id"]]
    assert ids("oleg",state="working") == []
    assert ids("nina") == [other["id"],mine["id"]]
    assert ids("mark",state="new") == [other["id"]]


@pytest.mark.parametrize("changes",[
    {"version":True}, {"version":0}, {"version":"1"}, {"kind":"unknown"},
    {"kind":"claim","message":"unexpected text"}, {"kind":"reply"},
    {"kind":"reply","message":" "}, {"kind":"reply","message":"x"*1001}
],ids=["bool","zero","str","unknown","unexpected-message","missing-message","blank","long"])
def test_invalid_action(client, ticket, changes):
    """An invalid action leaves the version unchanged."""
    path = f"/api/tickets/{ticket['id']}"
    headers = {"X-User":"mark"}
    data = {"kind":"claim","version":1} | changes
    assert client.post(path+"/actions",headers=headers,json=data).status_code == 422
    assert client.get(path,headers=headers).json()["version"] == 1
