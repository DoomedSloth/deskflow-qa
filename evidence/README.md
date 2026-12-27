# DeskFlow test results

[Project overview](../README.md) · [Test plan](../qa/README.md) · [Standalone HTML report](DeskFlow-QA.html) · [Environment](run.json)

**27 December 2026** · Windows · Python 3.12.14 · pytest 8.4.2 · Playwright 1.62.1 · Google Chrome

This directory contains a snapshot of a local test run. Download `DeskFlow-QA.html` and open it in a browser to filter the results and inspect failure details.

| Area | Observed result | Evidence |
|---|---|---|
| Current app | 67 passed, no skips or errors | [JUnit XML](pytest.xml) |
| Temporary RC1 copy | 3 passed, 4 detected the seeded defects | [RC1 JUnit XML](baseline.xml) |
| Coverage of the `desk` package | 174 of 174 executable lines, 18 of 18 branches | [Coverage JSON](coverage.json) |
| Browser | All 8 scenarios passed | [Playwright results](browser.json) |
| API collection | All 9 responses matched expectations | [HTTPX results](collection.json) |

The seven regression checks are part of the 67 pytest cases. The browser and collection runs are separate. The [18 manual cases](../qa/manual.csv) describe expected results and have no recorded execution status.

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

## Reproduce the results

After [setting up Python](../README.md#quick-start), use the project root and an active virtual environment.

```bash
python -m pytest -k first_response -v
python -m qa.check --baseline
python -m qa.collection
```

For the combined report, [install Playwright](../README.md#browser-tests) and run `python -m qa.check --baseline --ui`. New files go to `artifacts/` so you can compare them with this snapshot.
