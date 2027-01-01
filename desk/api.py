"""The X-User header selects a demo profile in the local FastAPI app."""
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from time import time

from fastapi import Depends, FastAPI, Header, Path as PathParam, Query
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from . import playground, queue, storage, studio, workspace, workspace_api
from .domain import USERS, LIMITS, RuleError, require
from .queue import Priority, Sla, State

STATIC = Path(__file__).parent / "web"
Key = Annotated[int, PathParam(ge=1, le=2**63 - 1)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)


class NewTicket(Input):
    title: str = Field(min_length=3, max_length=80)
    priority: Priority
    message: str = Field(min_length=1, max_length=1000)


class Action(Input):
    kind: Literal["claim", "reply", "resolve", "close", "reopen", "comment", "transfer"]
    version: int = Field(ge=1)
    message: str | None = Field(default=None, min_length=1, max_length=1000)
    target: str | None = Field(default=None, min_length=1)

    @model_validator(mode="after")
    def action_fields(self):
        if (self.kind in ("reply", "comment")) != (self.message is not None):
            raise ValueError("Only replies and comments require a message.")
        if self.kind == "transfer":
            if self.target is None or "message" in self.model_fields_set:
                raise ValueError("A transfer requires a target and forbids a message.")
        elif "target" in self.model_fields_set:
            raise ValueError("Only transfers accept a target.")
        return self


class Event(BaseModel):
    ticket_id: int
    version: int
    actor: str
    kind: str
    message: str | None
    target: str | None
    happened_at: int


class Summary(BaseModel):
    id: int
    title: str
    priority: Priority
    author: str
    assignee: str | None
    state: State
    version: int
    created_at: int
    first_response: int | None
    deadline: int
    sla: Sla


class QueueItem(Summary):
    waiting_since: int | None


class QueueStats(BaseModel):
    total: int
    new: int
    working: int
    overdue: int
    waiting: int


class QueuePage(BaseModel):
    items: list[QueueItem]
    total: int
    stats: QueueStats


class Ticket(QueueItem):
    history: list[Event]


class StartLab(Input):
    mode: playground.Mode


class LabState(BaseModel):
    id: str
    mode: playground.Mode
    now: int
    ticket: Ticket | None


class Advance(Input):
    seconds: Literal[1, 900, 3600, 86400]

    @field_validator("seconds", mode="before")
    @classmethod
    def integer_seconds(cls, value):
        if type(value) is not int:
            raise ValueError("Choose a whole number of seconds.")
        return value


class Guess(Input):
    case_id: playground.Case


class Verdict(BaseModel):
    correct: bool
    defect: playground.Case | None


def now():
    return int(time())


def actor(x_user: Annotated[str | None, Header()] = None) -> str:
    require(x_user in USERS, 401, "profile", "Choose a demo profile.")
    return x_user


User = Annotated[str, Depends(actor)]
Clock = Annotated[int, Depends(now)]


def register_lab(app, lab):
    @app.get("/studio", include_in_schema=False)
    def api_studio():
        return FileResponse(STATIC / "studio.html")

    @app.get("/api/lab/{id}/inspect", response_model=studio.Inspection)
    def inspect_lab(id: str, query: Annotated[studio.Options, Query()]):
        with lab.use(id) as session, storage.connection(session.path) as db:
            db.execute("PRAGMA query_only=ON")
            return studio.inspect(db, query.view, session.now(db))

    @app.get("/playground", include_in_schema=False)
    def practice():
        return FileResponse(STATIC / "playground.html")

    @app.post("/api/lab", status_code=201, response_model=LabState)
    def start_lab(data: StartLab):
        return lab.create(data.mode)

    @app.get("/api/lab/{id}", response_model=LabState)
    def read_lab(id: str):
        with lab.use(id) as session, storage.connection(session.path) as db:
            return session.snapshot(db)

    @app.delete("/api/lab/{id}", status_code=204)
    def delete_lab(id: str):
        lab.delete(id)

    @app.post("/api/lab/{id}/clock", response_model=LabState)
    def advance_lab(id: str, data: Advance):
        with lab.use(id) as session, storage.connection(session.path, write=True) as db:
            db.execute("UPDATE lab SET tick=tick+?", (data.seconds,))
            return session.snapshot(db)

    @app.post("/api/lab/{id}/reset", response_model=LabState)
    def reset_lab(id: str):
        with lab.use(id) as session, storage.connection(session.path, write=True) as db:
            db.execute("DELETE FROM history")
            db.execute("DELETE FROM tickets")
            db.execute("UPDATE lab SET tick=?", (playground.START,))
            return session.snapshot(db)

    @app.post("/api/lab/{id}/tickets", status_code=201, response_model=Ticket)
    def create_lab_ticket(id: str, data: NewTicket, user: User):
        with lab.use(id) as session, storage.connection(session.path, write=True) as db:
            return session.create_ticket(db, user, data)

    @app.post("/api/lab/{id}/tickets/{key}/actions", response_model=Ticket)
    def update_lab_ticket(id: str, key: Key, data: Action, user: User):
        with lab.use(id) as session, storage.connection(session.path, write=True) as db:
            return storage.apply(db, key, user, data.kind, data.version, data.message, session.now(db),
                                 target=data.target, rules=session.rules)

    @app.post("/api/lab/{id}/check", response_model=Verdict)
    def check_lab(id: str, data: Guess):
        with lab.use(id) as session, storage.connection(session.path, write=True) as db:
            return session.check(db, data.case_id)


def create_app(path):
    storage.initialize(path)
    workspace.initialize(path)
    lab = playground.Sessions()

    @asynccontextmanager
    async def lifespan(app):
        try:
            yield
        finally:
            lab.close()

    app = FastAPI(title="DeskFlow API", version="1.6", redoc_url=None, lifespan=lifespan,
                  description="Set X-User to ira, oleg, mark, or nina to select a demo profile.")
    app.state.lab = lab
    register_lab(app, lab)
    app.include_router(workspace_api.router(path, now))
    app.mount("/assets", StaticFiles(directory=STATIC), name="assets")

    @app.exception_handler(RuleError)
    async def rule_error(request, exc):
        return JSONResponse({"code": exc.code, "message": exc.message}, status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        if request.url.path.startswith("/api/qa/"):
            error = exc.errors()[0]
            field = ".".join(map(str, error["loc"]))
            return JSONResponse({"code": "invalid", "message": f"{field}: {error['msg']}"}, status_code=422)
        return await request_validation_exception_handler(request, exc)

    @app.get("/workspace", include_in_schema=False)
    def qa_workspace():
        return FileResponse(STATIC / "workspace.html")

    @app.get("/", include_in_schema=False)
    def home():
        return FileResponse(STATIC / "index.html")

    @app.get("/api/catalog")
    def catalog():
        return {"users": USERS, "limits": LIMITS}

    @app.get("/api/queue", response_model=QueuePage)
    def search_queue(user: User, clock: Clock, filters: Annotated[queue.Filters, Query()]):
        """Return a filtered page, match count and unfiltered counters for this profile."""
        with storage.connection(path) as db:
            return queue.page(db, user, filters, clock)

    @app.get("/api/tickets", response_model=list[Summary])
    def tickets(user: User, clock: Clock, state: State | None = None):
        with storage.connection(path) as db:
            return storage.inbox(db, user, state, clock)

    @app.get("/api/tickets/{key}", response_model=Ticket)
    def get_ticket(key: Key, user: User, clock: Clock):
        with storage.connection(path) as db:
            return storage.detail(db, key, user, clock)

    @app.post("/api/tickets", status_code=201, response_model=Ticket)
    def add(data: NewTicket, user: User, clock: Clock):
        with storage.connection(path, write=True) as db:
            return storage.create(db, user, data.title, data.priority, data.message, clock)

    @app.post("/api/tickets/{key}/actions", response_model=Ticket)
    def update(key: Key, data: Action, user: User, clock: Clock):
        with storage.connection(path, write=True) as db:
            return storage.apply(db, key, user, data.kind, data.version, data.message, clock,
                                 target=data.target)

    return app
