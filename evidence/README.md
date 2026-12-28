# DeskFlow test results

[Project overview](../README.md) · [Test plan](../qa/README.md) · [Standalone HTML report](DeskFlow-QA.html) · [Environment](run.json)

**28 December 2026** · Windows · Python 3.13.5 · pytest 8.4.2 · Playwright 1.62.1 · Chromium headless shell 151.0.7922.34

This directory contains a snapshot of a local test run. Download `DeskFlow-QA.html` and open it in a browser to filter the results and inspect failure details.

| Area | Observed result | Evidence |
|---|---|---|
| Current app | 129 passed, no skips or errors | [JUnit XML](pytest.xml) |
| Temporary RC1 copy | 3 passed, 4 detected the seeded defects | [RC1 JUnit XML](baseline.xml) |
| Coverage of the `desk` package | 269 of 269 executable lines, 56 of 56 branches | [Coverage JSON](coverage.json) |
| Browser | All 21 scenarios passed | [Playwright results](browser.json) |
| API collection | All 22 responses matched expectations | [HTTPX results](collection.json) |

The seven regression checks are part of the 129 pytest cases. The browser and collection runs are separate. The [45 manual cases](../qa/manual.csv) describe expected results and have no recorded execution status. All 45 references matched automated results with zero link errors. The counts in [run.json](run.json) describe traceability only.

### What this run exercised

- [Queue tests](../tests/test_queue.py) verify search, assignment filters, profile visibility, deadlines, current waits and pagination. [Browser scenarios U09–U21](../tests/ui/queue.spec.js) include out-of-order responses, detail retries, drafts, conflicts, paging and mobile navigation.
- [Collaboration tests](../tests/test_collaboration.py) cover customer comments, ownership transfers and startup with an older history schema. The [HTTPX replay](collection.json) checks 22 requests ending with eight committed events. Rejected actions and reads add no events.
- [Competing requests](../tests/test_concurrent.py) cover 25 simultaneous claim pairs, transfer versus reply and comment versus resolution. Each pair committed one event.
- [Storage checks](../tests/test_storage.py) compare the API against SQL and deliberately damage temporary histories to check the audits. [Reporting tests](../tests/test_reporting.py) simulate stale files, partial collections, malformed coverage and inconsistent browser results and invalid case links.

The HTML groups current pytest results by module. The coverage denominator includes only the Python package `desk`. Browser behavior, startup code, QA utilities and missing requirements fall outside that measure. The HTTPX replay checks status codes and JSON fields. The Postman JavaScript, GitHub-hosted CI, Docker and physical mobile devices were outside the saved run.

## Browser regressions

The [earlier Linux CI run](https://github.com/DoomedSloth/deskflow-qa/actions/runs/52150776818) failed U09 and U17. Two focused scenarios now control when responses arrive. Running them on Windows against [the previous app](browser-d16d447.json) reproduced both failures. The [current local results](browser.json) use the same Chromium headless shell. This comparison does not establish a successful Linux CI rerun.

| Earlier symptom | Controlled check | App at `d16d447` | Current app |
|---|---|---|---|
| U09 lost a search during initialization | U18 holds the catalog response while entering `NOTIFICATION` | Search value became empty | Search text stays visible and filters the queue |
| U17 scrolled before the mobile details loaded | U19 delays the selected ticket at 390 × 844 | Comment field had a viewport ratio of 0 | The entire field is visible and the detail panel has focus |

To repeat the comparison, extract a clean `git archive` of `d16d447` into a separate directory. Copy only the current [start.js](../tests/ui/start.js) and [queue.spec.js](../tests/ui/queue.spec.js) into that copy's `tests/ui/`. Install the dependencies as described in [Browser tests](../README.md#browser-tests). From each project root, run `python -m qa.browser -g "U18|U19"` with the same browser. Expect two failures in the older app and two passes in the corrected app.

A separate local repeat of the original scenarios passed 10 of 10 executions with `python -m qa.browser -g "U09|U17" --repeat-each=5`. Those repetitions are outside the 21-scenario total above.

## Can the tests detect a regression?

The [RC1 runner](../qa/baseline.py) copies the application into a temporary directory and introduces [four known defects](../qa/defects.json). It verifies the exact set of failing test names. The same tests then run against the current app.

| ID | Behavior in RC1 | Current behavior | Regression test |
|---|---|---|---|
| DF-01 | A reply at exactly 15 minutes counts as late | The reply meets the deadline | [test_first_response_boundary](../tests/test_sla.py) |
| DF-02 | The agent resolves a ticket before replying | The API returns 409 and code `answer` | [test_cannot_resolve_without_reply](../tests/test_workflow.py) |
| DF-03 | A second reply resets the first response time | The original time stays unchanged | [test_second_reply_does_not_reset_sla](../tests/test_workflow.py) |
| DF-04 | Reopening clears the assigned agent | The original agent stays assigned | [test_reopen_preserves_history](../tests/test_workflow.py) |

### DF-01 · The exact deadline

An urgent ticket opened at 10:00:00 allows a reply through 10:15:00. RC1 uses a strict comparison, so the two builds disagree only at the boundary.

| First reply | RC1 | Current build |
|---|---|---|
| 10:14:59 | `met` | `met` |
| 10:15:00 | `late` | `met` |
| 10:15:01 | `late` | `late` |

The [SQLite test](../tests/test_storage.py) also checks 900 and 901 seconds. Its [SQL query](../qa/sql/first_response.sql) derives elapsed time from the first reply in the event history.

## Queue benchmark

This [separate measurement](benchmark.json) uses 6,000 synthetic tickets and an agent profile. Both endpoints ran on one local Uvicorn server with a fixed clock. The script compared the shared fields of the first 25 summaries and verified the total. Only the paginated endpoint includes waiting timestamps and counters.

| Request | Ticket summaries | Uncompressed body | Median local time |
|---|---:|---:|---:|
| `GET /api/tickets` | 6,000 | 1,240,787 bytes | 76.558 ms |
| `GET /api/queue?limit=25` | 25 plus counters | 5,879 bytes | 8.130 ms |

Each endpoint received two warm-up requests and 10 measured requests in alternating order. Timing includes reading the entire body over loopback and excludes dataset setup, JSON decoding and validation. The endpoints return different amounts of data. These samples describe warm, sequential reads on this machine. They do not measure browser rendering, concurrent writes or production load.

## Reproduce the results

After [setting up Python](../README.md#quick-start), use the project root and an active virtual environment.

```bash
python -m pytest -k first_response -v
python -m qa.check --baseline --collection
python -m qa.benchmark
```

For the combined report, [install Playwright](../README.md#browser-tests) and run `python -m qa.check --baseline --collection --ui`. Leave `QA_BROWSER` unset to use Playwright's default Chromium headless shell. The benchmark prints its own JSON to standard output. The combined report and test files go to `artifacts/` so you can compare them with this snapshot.
