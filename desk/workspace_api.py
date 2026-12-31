"""HTTP contract for the local single-user QA workspace."""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path, Query
from pydantic import BaseModel, ConfigDict, Field, model_validator

from . import analytics, storage, workspace as qa

Key = Annotated[int, Path(ge=1, le=2**63 - 1)]
Id = Annotated[int, Field(ge=1, le=2**63 - 1)]
Title = Annotated[str, Field(min_length=1, max_length=160)]
Text = Annotated[str, Field(min_length=1, max_length=4000)]
Report = Annotated[str, Field(min_length=1, max_length=8000)]
Priority = Literal["P0", "P1", "P2", "P3"]
Status = Literal["open", "in_progress", "fixed", "retest", "closed", "reopened"]
Outcome = Literal["pending", "passed", "failed", "blocked", "skipped"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)


class Version(Input):
    version: Id


class NewCase(Input):
    title: Title
    module: str = Field(min_length=1, max_length=60)
    priority: Priority
    pre: str = Field(default="", max_length=4000)
    steps: Text
    expected: Text


class EditCase(NewCase, Version):
    pass


class Case(EditCase):
    id: int
    code: str
    test: str


class NewRun(Input):
    name: str = Field(min_length=1, max_length=120)
    release: str = Field(min_length=1, max_length=60)
    case_ids: list[Id] = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def unique_cases(self):
        if len(set(self.case_ids)) != len(self.case_ids):
            raise ValueError("Select each case only once.")
        return self


class Result(Version):
    status: Outcome
    notes: str = Field(max_length=4000)


class Item(BaseModel):
    case: Case
    status: Outcome
    notes: str
    defect_id: int | None


class Run(BaseModel):
    id: int
    name: str
    release: str
    created_at: int
    finished_at: int | None
    version: int
    counts: dict[Outcome, int]


class RunDetail(Run):
    items: list[Item]


class NewDefect(Input):
    title: Title
    case_id: Id
    run_id: Id | None = None
    severity: Literal["critical", "high", "medium", "low"]
    priority: Priority
    steps: Report
    expected: Report
    actual: Report
    source: Literal["manual", "run", "playground"]

    @model_validator(mode="after")
    def linked(self):
        if (self.source == "run") != (self.run_id is not None):
            raise ValueError("A run ID is required only for run defects.")
        return self


class Transition(Version):
    status: Status
    note: str = Field(max_length=4000)

    @model_validator(mode="after")
    def retest_note(self):
        if self.status in ("closed", "reopened") and not self.note:
            raise ValueError("A retest note is required.")
        return self


class Defect(NewDefect):
    id: int
    case_code: str
    status: Status
    version: int
    created_at: int
    updated_at: int


class Event(BaseModel):
    status: Status
    note: str
    at: int
    version: int


class DefectDetail(Defect):
    history: list[Event]


def router(path, clock):
    api = APIRouter(prefix="/api/qa", tags=["Workspace"])
    Time = Annotated[int, Depends(clock)]

    @api.get("/analytics", response_model=analytics.Snapshot)
    def dashboard():
        with storage.connection(path) as db:
            return analytics.snapshot(db)

    @api.get("/search")
    def search(q: Annotated[str, Query(min_length=1, max_length=80)]):
        with storage.connection(path) as db:
            return qa.search(db, q)

    @api.get("/cases", response_model=list[Case])
    def cases():
        with storage.connection(path) as db:
            return [dict(row) for row in db.execute("SELECT * FROM qa_cases ORDER BY id")]

    @api.post("/cases", status_code=201, response_model=Case)
    def add_case(data: NewCase):
        with storage.connection(path, write=True) as db:
            return qa.add_case(db, data.model_dump())

    @api.get("/cases/{id}", response_model=Case)
    def get_case(id: Key):
        with storage.connection(path) as db:
            return qa.get_case(db, id)

    @api.put("/cases/{id}", response_model=Case)
    def edit_case(id: Key, data: EditCase):
        with storage.connection(path, write=True) as db:
            return qa.edit_case(db, id, data.model_dump())

    @api.get("/runs", response_model=list[Run])
    def runs():
        with storage.connection(path) as db:
            return qa.run_summaries(db)

    @api.post("/runs", status_code=201, response_model=RunDetail)
    def add_run(data: NewRun, now: Time):
        with storage.connection(path, write=True) as db:
            return qa.add_run(db, data, now)

    @api.get("/runs/{id}", response_model=RunDetail)
    def get_run(id: Key):
        with storage.connection(path) as db:
            return qa.get_run(db, id)

    @api.put("/runs/{id}/results/{case_id}", response_model=RunDetail)
    def set_result(id: Key, case_id: Key, data: Result):
        with storage.connection(path, write=True) as db:
            return qa.set_result(db, id, case_id, data)

    @api.post("/runs/{id}/finish", response_model=RunDetail)
    def finish_run(id: Key, data: Version, now: Time):
        with storage.connection(path, write=True) as db:
            return qa.finish_run(db, id, data.version, now)

    @api.get("/defects", response_model=list[Defect])
    def defects():
        with storage.connection(path) as db:
            return [dict(row) for row in db.execute(qa.DEFECTS + " ORDER BY d.id DESC")]

    @api.post("/defects", status_code=201, response_model=DefectDetail)
    def add_defect(data: NewDefect, now: Time):
        with storage.connection(path, write=True) as db:
            return qa.add_defect(db, data, now)

    @api.get("/defects/{id}", response_model=DefectDetail)
    def get_defect(id: Key):
        with storage.connection(path) as db:
            return qa.get_defect(db, id)

    @api.post("/defects/{id}/transition", response_model=DefectDetail)
    def transition(id: Key, data: Transition, now: Time):
        with storage.connection(path, write=True) as db:
            return qa.change_defect(db, id, data, now)

    return api
