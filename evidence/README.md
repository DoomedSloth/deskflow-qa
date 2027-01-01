# DeskFlow test results

[Project overview](../README.md) · [Test plan](../qa/README.md) · [Standalone HTML report](DeskFlow-QA.html) · [Environment](run.json)

**31 December 2026** · Windows · Python 3.13.5 · pytest 8.4.2 · Playwright 1.62.1 · Chromium headless shell 151.0.7922.34

This snapshot records a local DeskFlow 1.6 run. Historical browser failures and the earlier queue benchmark are identified separately below. Download `DeskFlow-QA.html` and open it in a browser to filter the results and inspect failure details.

| Area | Observed result | Evidence |
|---|---|---|
| Current app | 173 passed, no skips or errors | [JUnit XML](pytest.xml) |
| Temporary RC1 copy | 3 passed, 4 detected the seeded defects | [RC1 JUnit XML](baseline.xml) |
| Coverage of the `desk` package | 838 of 838 executable lines, 98 of 98 branches | [Coverage JSON](coverage.json) |
| Browser | All 60 scenarios passed | [Playwright results](browser.json) |
| API collection | All 22 responses matched expectations | [HTTPX results](collection.json) |

The seven regression checks are part of the 173 pytest cases. The browser and collection runs are separate. The [109 manual cases](../qa/manual.csv) describe expected results and have no recorded execution status. All 109 references matched automated results with zero link errors. The counts in [run.json](run.json) describe traceability only.

### What this run exercised

- [Queue tests](../tests/test_queue.py) verify search, assignment filters, profile visibility, deadlines, current waits and pagination. [Browser scenarios U09–U21](../tests/ui/queue.spec.js) include out-of-order responses, detail retries, drafts, conflicts, paging and mobile navigation.
- [Collaboration tests](../tests/test_collaboration.py) cover customer comments, ownership transfers and startup with an older history schema. The [HTTPX replay](collection.json) checks 22 requests ending with eight committed events. Rejected actions and reads add no events.
- [Competing requests](../tests/test_concurrent.py) cover 25 simultaneous claim pairs, transfer versus reply and comment versus resolution. Each pair committed one event.
- [Storage checks](../tests/test_storage.py) compare the API against SQL and deliberately damage temporary histories to check the audits. [Reporting tests](../tests/test_reporting.py) simulate stale files, partial collections, malformed coverage, inconsistent browser results and invalid case links.

The HTML groups current pytest results by module. The coverage denominator includes only the Python package `desk`. Browser behavior, startup code, QA utilities and missing requirements fall outside that measure. The HTTPX replay checks status codes and JSON fields. The Postman JavaScript, GitHub-hosted CI, Docker and physical mobile devices were outside the saved run.

## API Studio and SQL Inspector

The seven [query tests](../tests/test_studio.py) check fixed views against isolated SQLite databases, including missing events and inconsistent timestamps. In the HTML report, select **Show Studio tests** to review them. M92–M109 link these checks and [U50–U60](../tests/ui/studio.spec.js) to the manual catalog.

In U55, both Buggy replies succeeded over HTTP. The audit found the stored 11:30 UTC timestamp instead of the original 10:30 UTC reply. U60 checked that the draft linked to M55 contained both times without the session ID. The workspace listed zero defects before Save and one afterward. These records lived only in the temporary test database.

## Dashboard and release analytics

The totals include seven [Python checks](../tests/test_analytics.py) and nine [browser checks](../tests/ui/analytics.spec.js). Select **Show analytics tests** in the HTML report for the Python results. M76–M91 link the manual catalog to these checks.

The dashboard reads completed manual runs in the selected database. These automated tests create their own temporary records. The [optional example database](../README.md#dashboard-and-release-analytics) contains fictional outcomes and contributes no results to this report.

| Checks | What the scenario verifies |
|---|---|
| U41–U42 | A fresh dashboard shows no fabricated release. A new run appears as active. Refresh follows a critical defect through retest and closure, updating severity and status totals. |
| U43–U44 | A blocked and skipped release has no pass rate. A blocked rerun supersedes the older failure for that case. The completed run link excludes work in progress. |
| U45 | Moving from one pass in three to two passes in three yields +33.3 percentage points. A missing case and an explicit skip remain distinct. A result link opens the correct run item. |
| U46–U47 | The export retains the entire release pair, case revisions and source run IDs despite the module filter. The trend supports keyboard selection and nonadjacent comparisons. |
| U48–U49 | Refresh recovers after a 503. The Russian dark layout fits at 390 px and preserves the original case title. |

## QA workspace

The current totals include eight [workspace API tests](../tests/test_workspace.py) and ten [browser checks](../tests/ui/workspace.spec.js). Choose **Show workspace tests** in the HTML report to filter the Python results. Manual cases M61–M75 reference these areas. Workspace run records are local user data and do not enter this snapshot.

| Browser checks | Observed behavior |
|---|---|
| U31–U32 | A case edit left the original run intact. Comparing releases identified changed versions, results, additions and removals. |
| U33 | A failed result in a finished run linked to a new defect. The downloaded Markdown included the notes, case version and defect ID. |
| U34 | A Buggy DF-02 resolution produced a Fail draft for M54. A Stable retest returned 409 before closure. The saved defect contained no lab session ID. |
| U35 | Reopening preserved the failing retest note across a reload. |
| U36–U37 | A 390 px viewport supported selection, filtering, a skipped result and returning to tickets. Theme and language choices persisted while stored case text remained unchanged. |
| U38–U39 | Irina could open her own ticket from search. Another customer's ticket stayed hidden. During a simulated ticket search outage, each QA record kept its correct title, type label, identifier and destination. U39 caught a navigation ordering regression in an earlier local run and passed after the fix. |
| U40 | A language change during a conflicting edit preserved the original case version. The API rejected the stale save with 409 and the editor retained the local draft. |

## QA Playground

The current totals include 22 [API tests](../tests/test_playground.py) and nine [browser scenarios](../tests/ui/playground.spec.js) for practice sessions. Choose **Show playground tests** in the HTML report for API results. Browser checks U22–U30 appear under **Playwright**.

| Risk | Evidence |
|---|---|
| A practice fault changes the main queue | Two lab sessions and a desk ticket coexist with the same numeric ID. Only the addressed session changes. |
| A delayed claim captures a replacement ticket | After reset, the new ticket has a different ID. The old claim returns 404 and the new ticket remains unassigned at version 1. |
| Both agents win TC-042 | Two HTTP clients start together. U22 verifies the two responses and the displayed SQLite history with one creation and one claim. |
| A scenario identifies the wrong defect | U23–U26 compare Stable and Buggy. U28 infers the single deviation across four scenarios and submits a correct guess. The API matrix exercises all four hidden selections. |
| A user loses evidence or exposes a session ID | U27 checks the downloaded Markdown for the chosen verdict, notes, HTTP evidence and redaction. |
| The app cannot recover from startup failure or a narrow layout | U29 retries a failed session request. U30 crosses the SLA deadline at 390 × 844. |

The intended differences between practice modes count as successful checks when their behavior matches the scenario. The separate RC1 run below changes the regular ticket rules in a temporary source copy.

## Browser regressions

The [earlier Linux CI run](https://github.com/DoomedSloth/deskflow-qa/actions/runs/52150776818) failed U09 and U17. Two focused scenarios now control when responses arrive. The [archived Windows replay](browser-d16d447.json) on 28 December 2026 used the app at `d16d447` with the two targeted tests from the 1.2 update. It reproduced both failures. The [current local results](browser.json) use the same Chromium headless shell. This comparison does not establish a successful Linux CI rerun.

| Earlier symptom | Controlled check | App at `d16d447` | Current app |
|---|---|---|---|
| U09 lost a search during initialization | U18 holds the catalog response while entering `NOTIFICATION` | Search value became empty | Search text stays visible and filters the queue |
| U17 scrolled before the mobile details loaded | U19 delays the selected ticket at 390 × 844 | Comment field had a viewport ratio of 0 | The entire field is visible and the detail panel has focus |

To repeat the comparison, extract a clean `git archive` of `d16d447` into a separate directory. Copy only the current [start.js](../tests/ui/start.js) and [queue.spec.js](../tests/ui/queue.spec.js) into that copy's `tests/ui/`. Install the dependencies as described in [Browser tests](../README.md#browser-tests). From each project root, run `python -m qa.browser -g "U18|U19"` with the same browser. Expect two failures in the older app and two passes in the corrected app.

A separate local repeat during the 1.2 update passed 10 of 10 executions with `python -m qa.browser -g "U09|U17" --repeat-each=5`. Those repetitions are outside the 60-scenario total above.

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

This [archived API 1.2 measurement](benchmark.json) predates the Playground update. It used 6,000 synthetic tickets and an agent profile. Both endpoints ran on one local Uvicorn server with a fixed clock. The script compared the shared fields of the first 25 summaries and verified the total. Only the paginated endpoint includes waiting timestamps and counters.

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
