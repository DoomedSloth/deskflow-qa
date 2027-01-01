
## What happens when two agents claim the same ticket?

In [test_parallel_claim](tests/test_concurrent.py), two threads wait at a barrier and submit requests with the same ticket version. Either agent can win. The diagram shows one valid outcome.

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/concurrency-dark-v2.svg">
  <img src="docs/concurrency-light-v2.svg" alt="Concurrent ticket claim sequence: Mark and Nina claim version 1, Mark wins, Nina receives a stale response">
</picture>

</div>

In each of **25 rounds**, the test checks both responses against SQLite. The successful agent must own the ticket, the version must be 2, and the history must contain exactly one claim by that agent. [Browser test U06](tests/ui/desk.spec.js) checks that the other agent sees a conflict message and the updated assignment.

The same file checks two more races. A transfer competes with the current agent's reply. A customer comment competes with resolution. Each pair must commit exactly one event.

## Quick start

Use Python 3.12 or 3.13. Clone the repository or extract the source archive, then open a terminal in the project directory. The test suite creates its own databases and local servers. You need internet access to install dependencies.

On Windows, double-click `Run-Tests.cmd` to run pytest and open the HTML report. Use `Start-DeskFlow.cmd` to explore the [demo](http://127.0.0.1:8774/). Switch profiles to see both sides of the conversation. Stop the server with Ctrl+C.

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

### Try the demo

Run `python start.py` and open [DeskFlow](http://127.0.0.1:8774/). To try this flow in a separate database, start with a new filename such as `python start.py --db data/walkthrough.sqlite3`.

1. Select Mark and search for `#3` in the fresh demo. Reply to Irina's notification question.
2. Switch to Irina and add a comment. Return to Mark. Resolution is unavailable until an agent answers the new comment.
3. Transfer to Nina, filter to her assigned tickets and send a follow-up. Nina can now resolve. Irina can accept the resolution or reopen the ticket.

Filter the queue to tickets that need a reply and sort by longest wait. The wait begins with the first unanswered customer message. Additional comments, claims and transfers keep the original timestamp. A reply clears the wait. The first response SLA remains independent, so an on-time ticket can still need a follow-up.

The queue also supports Unicode subject search, exact ticket numbers, priority, assignment, first response deadline order and pages of 25. On narrow screens, switch between the queue and conversation. Unsent replies and comments stay in memory per profile and ticket during in-app refreshes and stale-write conflicts. Reloading or closing the tab clears them.

### QA Playground

Open [QA Playground](http://127.0.0.1:8774/playground) from the ticket queue after starting the demo. Each practice session uses a temporary SQLite database and a clock starting at 10:00 UTC on 1 January 2026. Changes stay separate from the main desk.

1. Choose **Stable** and step through **TC-042**. Two agents send real HTTP requests for the same ticket version. Inspect both responses, then expand **SQLite history**. You should see a creation event and one successful claim.
2. Run **DF-01** in Stable, then in **Buggy**. Compare the observed first response at the exact 15-minute deadline with the expected result. The other three scenarios cover premature resolution, a second reply and ownership after reopening.
3. Choose **Challenge** and run DF-01 through DF-04. Exactly one rule has changed. Submit one guess for the session. Resetting the ticket keeps the hidden rule and any previous guess.
4. Set a manual **Pass** or **Fail**, add notes and download the Markdown report before starting a new session. The export includes steps, expected and observed behavior, notes and HTTP evidence. Session IDs are redacted. Keep notes fictional.

**Reset** clears the ticket and restores the clock. Notes and verdicts are kept per scenario in the current page. Changing mode or starting a new session clears them. Idle sessions expire after 30 minutes of real time. The practice clock can move forward without expiring the session.

### API Studio and SQL Inspector

Open [API Studio](http://127.0.0.1:8774/studio) to send requests and inspect the same temporary SQLite database. Use fictional data. The session starts in **Stable** and leaves the regular queue untouched.

1. Choose **Create ticket**, edit the JSON and send it. Compare HTTP 201 with the title, version and NULL fields in **Ticket**.
2. Select **Claim ticket** and send it as Mark. Restore the claim from history, set **Expected status** to 409 and resend the original version. Check **Event history** for exactly one claim.
3. Reset the ticket and choose **Run DF-03**. In Stable, two replies leave the first reply time at 10:30 UTC. Switch to **Buggy** and repeat. The first reply audit shows 11:30 stored against 10:30 expected, even though both replies succeeded.
4. Download **JSON** before changing sessions. It includes requests, responses, timings and the current inspection. The session ID is hidden, but your ticket text is included.
5. Open the defect draft from the Buggy finding. Review case M55 and both timestamps. Only saving the form adds a defect to the workspace.

![API Studio and SQL Inspector with a practice ticket](docs/api-studio.png)

### QA workspace

Open [Test cases](http://127.0.0.1:8774/workspace#cases). The catalog starts with 109 examples from [manual.csv](qa/manual.csv). Create a case or select existing cases, choose **New run**, and enter a run name and release. A run stores the exact case text and version at creation. Editing the catalog leaves earlier runs intact.

- Record Passed, Failed, Blocked or Skipped with notes. Finish once every case has a result. Compare another run to see added and removed cases, version changes and changed outcomes. Download a Markdown summary for the selected run.
- File a defect from a failed result, directly from **Defects**, or after marking a completed Playground scenario **Fail**. For a reproducible example, run DF-02 in Buggy and inspect the prefilled M54 draft. Review it before saving. The lab session ID stays out of the defect.
- Move the defect through In progress, Fixed and Retest. Repeat the check in Stable. Enter a retest note to close it or reopen it for more work. The original failed result remains in its run.

Use the search bar for cases, runs, defects and tickets visible to the selected demo profile. QA records are shared locally. The profile filter applies only to tickets. English and Russian labels and the light or dark theme persist across pages. Switching languages keeps user-entered record text intact.

### Dashboard and release analytics

Open [Dashboard](http://127.0.0.1:8774/workspace#dashboard) to inspect active runs, the latest completed run, open defects and recent activity. **Refresh** reads a new snapshot. A case with an automation link has a catalog reference. That count says nothing about whether the check ran.

[Analytics](http://127.0.0.1:8774/workspace#analytics) compares completed releases. Start with the two most recent releases or select any pair. Filter by module or change, follow a case to its recorded result, or download the full comparison as Markdown. The existing run comparison still compares two individual runs.

![Demo comparison of releases 1.4 and 1.5 with a pass rate trend and two regressions](docs/release-analytics.png)

*The comparison uses fictional results from the optional demo database.*

- For each release, the latest completed result for each case wins, including Blocked and Skipped. A rerun of one case leaves other cases intact.
- The pass rate is `passed / (passed + failed)`. Blocked and skipped counts stay visible. A dash means there are no executed verdicts. The difference is measured in percentage points before rounding.
- A change from Passed to Failed flags a possible regression. Check both case revisions. A changed expectation can explain a different outcome even when the application behaves the same.

**Optional example.** With the virtual environment active and the demo server stopped, choose a new database path and run these commands.

```bash
python -m qa.demo_analytics --db data/analytics-demo.sqlite3
python start.py --db data/analytics-demo.sqlite3
```

Open [Dashboard](http://127.0.0.1:8774/workspace#dashboard) or [Analytics](http://127.0.0.1:8774/workspace#analytics). The generator refuses to overwrite an existing file. These fictional results illustrate release analysis. The saved automated test evidence is separate.

### Existing SQLite database

Stop the server and back up the existing database before first launch. The default file is `data/desk.sqlite3`. If you use `--db` or `DESK_DB`, back up that file instead. For example, with the server stopped on Windows, run `Copy-Item data/desk.sqlite3 data/desk-before-upgrade.sqlite3` using an unused backup name. Startup adds missing `history.target` and `tickets.waiting_since` columns. It reconstructs the waiting timestamp from the first customer message after the last reply in event version order. Previous events remain intact, and existing databases do not receive duplicate demo data. Workspace startup creates separate QA tables in the same file and imports only missing case codes. Existing case edits, runs and defects survive restarts. The [ticket migration test](tests/test_collaboration.py) and [workspace migration test](tests/test_workspace.py) check repeated startups.

## Explore the tests

| Module | Cases | What can go wrong? |
|---|---:|---|
| [REST API](tests/test_api.py) | 33 | Invalid fields are accepted or the queue exposes another customer's tickets |
| [SLA rules](tests/test_sla.py) | 17 | A reply at the exact deadline is classified as late |
| [Workflow](tests/test_workflow.py) | 10 | A role bypasses a transition or a second reply resets the clock |
| [Queue](tests/test_queue.py) | 22 | A filter exposes restricted counts, drops matches or sorts deadlines incorrectly |
| [Collaboration](tests/test_collaboration.py) | 22 | A handoff loses context or an agent resolves an unanswered comment |
| [SQLite](tests/test_storage.py) | 13 | A failed history write leaves the ticket partially updated |
| [Concurrency](tests/test_concurrent.py) | 3 | Competing actions both succeed on the same version |
| [API Studio and SQL Inspector](tests/test_studio.py) | 7 | A query reads another session or misses a discrepancy between the ticket and its history |
| [QA Playground](tests/test_playground.py) | 22 | A training fault affects real tickets, an old claim reaches a new ticket or a challenge allows another guess |
| [Release analytics](tests/test_analytics.py) | 7 | Reruns distort rates or counts mix different snapshots |
| [QA workspace](tests/test_workspace.py) | 8 | Another edit overwrites a case, a finished run changes or a defect loses its history |
| [QA reporting](tests/test_reporting.py) | 8 | Old or incomplete evidence hides a failure |
| [Demo startup](tests/test_demo.py) | 1 | A restart duplicates demo data or overwrites a user ticket |

[Fixtures](tests/conftest.py) give each API test its own database under `tmp_path`. The `ticket → assigned → answered → resolved` chain creates the state a test needs. A clock override makes time boundaries deterministic. The rollback test uses `monkeypatch` to simulate a failed audit write.

```bash
python -m pytest -m smoke -v
python -m pytest -m "api and not smoke" -q
python -m pytest -k first_response -v
python -m pytest tests/test_concurrent.py -v
python -m pytest --cov=desk --cov-branch --cov-report=term-missing
```

Run `python -m qa.check` to generate JUnit XML, coverage JSON and an HTML report in `artifacts/`. Add `--baseline` to verify the four seeded defects first and `--collection` for the HTTPX replay. The runner checks the exact set of expected failures in a temporary copy. All tests must pass against the current app. Local runs leave the [saved results](evidence/README.md) unchanged.

Open [the saved HTML report](evidence/DeskFlow-QA.html) locally to explore the results. Follow the link summary to 109 [manual cases](qa/manual.csv). Filter by priority, automated outcome or ID. Expand a case to inspect its related pytest parameters or jump to its browser check. These outcomes describe automated checks only. Manual execution is unrecorded.

## Browser tests

Use Node.js 20 or later. In PowerShell you can use `npm.cmd` and `npx.cmd`.

```bash
npm ci
npx playwright install chromium
python -m qa.check --baseline --collection --ui
```

Each of the 60 scenarios gets a fresh database and local server. To use an installed Google Chrome on Windows, set `$env:QA_BROWSER="chrome"` in PowerShell before running the browser tests. Use `python -m qa.browser` to run them separately.

[Two timing regressions](evidence/README.md#browser-regressions) have focused checks. U18 delays the profile catalog while the user types. U19 delays the selected ticket on a narrow screen. Run `python -m qa.browser -g "U18|U19"` to isolate them.

Run `python -m pytest tests/test_playground.py -q` for the practice API and `python -m qa.browser playground.spec.js` for nine browser checks. These include the two-agent race, all four Stable/Buggy comparisons, a Challenge solved from observed behavior, a Markdown download, startup recovery and a narrow viewport.

Use `python -m qa.browser workspace.spec.js` for the ten workspace scenarios, including a real Playground failure followed by a Stable retest, a downloaded run summary and a conflicting case edit during a language change.

Run `python -m qa.browser analytics.spec.js` for nine dashboard and release checks, including empty states, rounding, export, recovery and mobile navigation.

Run `python -m qa.browser studio.spec.js` for eleven checks of the request editor, SQL results, expired sessions, JSON export and mobile navigation.

## API and Docker

Run `python start.py` and open [DeskFlow](http://127.0.0.1:8774/), [OpenAPI](http://127.0.0.1:8774/openapi.json) or [Swagger UI](http://127.0.0.1:8774/docs). Swagger UI may require an internet connection.

On a fresh demo, this example finds ticket #3 as Mark and transfers it to Nina at version 2. Run it from a shell with curl, using Bash line continuations. For a changed ticket, use the version from the latest read.

```bash
curl -H 'X-User: mark' 'http://127.0.0.1:8774/api/queue?q=%233&scope=mine&needs_reply=true&sort=waiting'
curl -H 'X-User: mark' -H 'Content-Type: application/json' \
  -d '{"kind":"transfer","version":2,"target":"nina"}' \
  'http://127.0.0.1:8774/api/tickets/3/actions'
```

In API 1.6, the queue returns matching `items`, the filtered count `total` and profile-wide `stats` including `waiting`. Queue items and full ticket responses include `waiting_since` in Unix seconds or `null`. The legacy `GET /api/tickets` list keeps the previous shape. A successful transfer increments the version and adds one event. Sending the previous version again returns 409 `stale`. The [test plan](qa/README.md) lists action rules and error codes.

Run the 22 [Postman requests](qa/DeskFlow.postman_collection.json) in order. Alternatively, `python -m qa.collection` starts a temporary server and checks the same requests through HTTPX. Use Postman or Newman to execute the JavaScript assertions.

Run `python -m qa.benchmark` for a separate, local comparison of the first page with the full ticket list. With 6,000 synthetic tickets, the [earlier API 1.2 benchmark](evidence/benchmark.json) returned 5,879 bytes for 25 tickets and counters versus 1,240,787 bytes for all 6,000 summaries. See [measurements and limitations](evidence/README.md#queue-benchmark).

For Docker, run `docker compose up --build` and open the same local address. Use `docker compose down` to stop the service. The `db` volume retains the demo data.

## Continuous integration

The [GitHub Actions workflow](.github/workflows/test.yml) runs on pushes to `main`, pull requests and manual dispatch. The two jobs run independently. Open **Actions → DeskFlow QA** to review the summary and download the results.

| Artifact | Contents |
|---|---|
| `deskflow-python` | HTML report, JUnit XML, coverage, RC1 comparison and HTTPX results |
| `deskflow-browser` | Playwright JSON results and traces for failed browser tests |

Use the [bug report form](.github/ISSUE_TEMPLATE/bug_report.yml) to share reproducible issues with fictional data.

## Scope

This is an AI-assisted Junior QA portfolio project. The demo uses an `X-User` header for profile selection and has no authentication. Run it locally with fictional data only. The saved Windows run covers pytest, HTTPX and Chromium headless shell. Docker, GitHub-hosted runners and the Postman client were outside that run.
