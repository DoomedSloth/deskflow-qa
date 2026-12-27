# DeskFlow · QA automation for a support desk

**Python · pytest · FastAPI · HTTPX · SQLite · Playwright · GitHub Actions**

DeskFlow is a small support app with a full-stack test suite. Customers open tickets and accept or reopen resolutions. Agents share a queue. The tests focus on three risks that can affect customers directly — conflicting assignments, lost messages and incorrect first response deadlines.

[Results and defects](evidence/README.md) · [Test plan](qa/README.md) · [Manual cases](qa/manual.csv) · [Postman collection](qa/DeskFlow.postman_collection.json) · [CI workflow](.github/workflows/test.yml)

| Local run on 27 December 2026 | Result | Scope |
|---|---:|---|
| [pytest](tests/) | **67/67 passed** | Business rules, REST API, access control, transactions and concurrency |
| [Playwright](tests/ui/desk.spec.js) | **8/8 passed** | Customer and agent workflows in Chrome, including a 390 px viewport |
| [HTTPX](qa/collection.py) | **9/9 passed** | Status codes and response fields from the API collection |
| [Regression checks](qa/defects.json) | **4/4 defects detected** | Four rules deliberately changed in a temporary copy, then retested against the current app |

## What happens when two agents claim the same ticket?

In [test_parallel_claim](tests/test_concurrent.py), two threads wait at a barrier and submit requests with the same ticket version. Either agent can win. The diagram shows one valid outcome.

```mermaid
sequenceDiagram
    participant M as Mark
    participant N as Nina
    participant A as API
    participant D as SQLite
    par Concurrent requests
        M->>A: Claim, version 1
    and
        N->>A: Claim, version 1
    end
    A->>D: Assign Mark and record the claim
    D-->>A: Version 2
    A-->>M: 200 OK
    A->>D: Read the version for Nina's request
    D-->>A: Version 2
    A-->>N: 409 stale
```

In each of **25 rounds**, the test checks both responses against SQLite. The successful agent must own the ticket, the version must be 2, and the history must contain exactly one claim by that agent. [Browser test U06](tests/ui/desk.spec.js) checks that the other agent sees a conflict message and the updated assignment.

## Quick start

Use Python 3.12. Clone the repository or extract the source archive, then open a terminal in the project directory. The test suite creates its own databases and local servers. You need internet access to install dependencies.

On Windows, double-click `Run-Tests.cmd` to run pytest and open the HTML report. Use `Start-DeskFlow.cmd` to explore the [demo](http://127.0.0.1:8774/). Choose a profile in the upper right. Stop the server with Ctrl+C.

### Windows PowerShell

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pytest -q
```

### Linux and macOS

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m pytest -q
```

The commands below assume an active virtual environment. In PowerShell, you can replace `python` with `.\.venv\Scripts\python.exe` without activating it.

## Explore the tests

| Module | Cases | What can go wrong? |
|---|---:|---|
| [REST API](tests/test_api.py) | 33 | Invalid fields are accepted or the queue exposes another customer's tickets |
| [SLA rules](tests/test_sla.py) | 17 | A reply at the exact deadline is classified as late |
| [Workflow](tests/test_workflow.py) | 10 | A role bypasses a transition or a second reply resets the clock |
| [SQLite](tests/test_storage.py) | 5 | A failed history write leaves the ticket partially updated |
| [Concurrency](tests/test_concurrent.py) | 1 | Two agents claim the same ticket |
| [Demo startup](tests/test_demo.py) | 1 | A restart duplicates demo data or overwrites a user ticket |

[Fixtures](tests/conftest.py) give each API test its own database under `tmp_path`. The `ticket → assigned → answered → resolved` chain creates the state a test needs. A clock override makes time boundaries deterministic. The rollback test uses `monkeypatch` to simulate a failed audit write.

```bash
python -m pytest -m smoke -v
python -m pytest -m "api and not smoke" -q
python -m pytest -k first_response -v
python -m pytest tests/test_concurrent.py -v
python -m pytest --cov=desk --cov-branch --cov-report=term-missing
```

Run `python -m qa.check` to generate JUnit XML, coverage JSON and an HTML report in `artifacts/`. Add `--baseline` to verify the four seeded defects first. The runner checks the exact set of expected failures in a temporary copy. All tests must pass against the current app. Local runs leave the [saved results](evidence/README.md) unchanged.

## Browser tests

Use Node.js 20 or later. In PowerShell you can use `npm.cmd` and `npx.cmd`.

```bash
npm ci
npx playwright install chromium
python -m qa.check --baseline --ui
```

Each of the eight scenarios has a separate local server. To use an installed Google Chrome on Windows, set `$env:QA_BROWSER="chrome"` in PowerShell before running the browser tests. Use `python -m qa.browser` to run them separately.

## API and Docker

Run `python start.py` and open [DeskFlow](http://127.0.0.1:8774/), [OpenAPI](http://127.0.0.1:8774/openapi.json) or [Swagger UI](http://127.0.0.1:8774/docs). Swagger UI may require an internet connection.

Run the nine [Postman requests](qa/DeskFlow.postman_collection.json) in order. Alternatively, `python -m qa.collection` starts a temporary server and checks the same requests through HTTPX. Use Postman or Newman to execute the JavaScript assertions.

For Docker, run `docker compose up --build` and open the same local address. Use `docker compose down` to stop the service. The `db` volume retains the demo data.

## Continuous integration

The [GitHub Actions workflow](.github/workflows/test.yml) runs on pushes to `main`, pull requests and manual dispatch. The two jobs run independently. Open **Actions → DeskFlow QA** to review the summary and download the results.

| Artifact | Contents |
|---|---|
| `deskflow-python` | HTML report, JUnit XML, coverage, RC1 comparison and HTTPX results |
| `deskflow-browser` | Playwright JSON results and traces for failed browser tests |

Use the [bug report form](.github/ISSUE_TEMPLATE/bug_report.yml) to share reproducible issues with fictional data.

## Scope

This is an AI-assisted Junior QA portfolio project. The demo uses an `X-User` header for profile selection and has no authentication. Run it locally with fictional data only. The saved Windows run covers pytest, HTTPX and Chrome. Docker, GitHub-hosted runners and the Postman client were outside that run.
