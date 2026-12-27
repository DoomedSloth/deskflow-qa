# DeskFlow test plan

[Project overview](../README.md) · [Manual cases](manual.csv) · [Defect records](defects.json) · [Saved results](../evidence/README.md)

## Run the checks

Use the [project setup](../README.md#quick-start) and activate the virtual environment from the repository root. Start with the smallest suite that exercises the change.

| Command | Scope |
|---|---|
| `python -m pytest -m smoke -q` | Critical flows, queue visibility and competing claims |
| `python -m pytest -m db -q` | SQLite audits, rollback and migration |
| `python -m pytest -m concurrency -q` | Two concurrent HTTP clients on loopback |
| `python -m qa.check --baseline --collection` | Current pytest suite, branch coverage, seeded defects and 15 HTTPX requests |
| `python -m qa.browser -g U11` | One browser scenario after [Playwright setup](../README.md#browser-tests) |
| `python -m qa.check --baseline --collection --ui` | Full local report including all browser scenarios |
| `python -m qa.summary` | Markdown summary of available artifacts |

The suite currently has 119 pytest cases, including parameter combinations and seven regression cases. Playwright runs 17 scenarios in isolated demos. Review the 36 [manual cases](manual.csv) separately. Their links identify related automated checks. Record manual outcomes with the build, profile, browser and evidence when executing them.

## Release risks

| Priority | Risk | What to verify |
|---|---|---|
| P0 | A customer sees another customer's data | Check direct reads, search by exact ID, empty results and aggregate counters. Delay an old queue response while changing filters. |
| P0 | An update disappears or an action happens twice | Compare the attempted version, response, persisted ticket and event sequence. Ensure all three competing action pairs have exactly one winner. |
| P0 | The wrong agent responds or a follow-up is ignored | Transfer an unanswered comment, reject the former owner and block resolution until a reply. Inspect both profiles' histories. |
| P0 | A faulty run appears successful | Check stage exit codes and artifacts. Inject missing files, empty coverage, a failed browser item or a failed middle request. |
| P1 | A queue hides work or loses a draft | Exercise deadline order, pagination, combined filters, in-app refresh, stale replies and profile switching. |
| P2 | Layout impedes a common task | Check form usability, horizontal scrolling and navigation on a narrow viewport. |

## API contracts

Pass `X-User` on ticket and queue requests. Customers `ira` and `oleg` see their own tickets. Agents `mark` and `nina` share the queue. These are demo profiles. An unknown or missing profile returns 401 `profile`. Another customer's ticket returns 403 `access`.

`POST /api/tickets` accepts a customer's title (3–80 characters), message (1–1000) and priority. A successful creation returns 201, state `new`, version 1 and one event. Send `kind` and the last read `version` to `POST /api/tickets/{id}/actions`.

| Action | Required state and actor | Expected change |
|---|---|---|
| `claim` | New, agent | Set owner and move to working |
| `comment` | New or working, original customer | Append a message without changing ownership or first response |
| `reply` | Working, assigned agent | Append a message and set first response once |
| `transfer` | Working, assigned agent | Record a different agent as `target` and change owner |
| `resolve` | Working, assigned agent with a reply after the latest comment | Move to resolved |
| `reopen` | Resolved, original customer | Return to working with the same agent |
| `close` | Resolved, original customer | Move to closed and reject further actions |

Each success increments the version and appends exactly one event. Replies and comments require a message. Transfers require a target and forbid a message. A former owner acting on the current version gets 403 `assignee`. A stale authorized write gets 409 `stale`. Premature resolution gets 409 `answer`. Compare event versions even when timestamps tie. Rejected actions leave both tables unchanged.

### Queue

`GET /api/queue` returns `items`, the filtered count `total` before pagination and profile-wide `stats` (total, new, working, overdue). Search `q` accepts a case-insensitive subject substring or exact number such as `%2312` for ticket #12. Percent and underscore are literal. Combine `state`, `priority`, `sla` and agent-only `scope=mine` or `scope=unassigned`. Customer scope requests return 403. Unknown filters and invalid bounds return 422.

The default page has 25 items, newest ID first. Check `limit` from 1 to 100 and non-negative `offset`. With `sort=deadline`, unanswered tickets come first in ascending deadline order. Newer IDs break ties. Answered tickets follow in descending ID order. Keep the legacy `GET /api/tickets` list contract covered.

### HTTP collection

Run `python -m qa.collection` for a standalone HTTPX replay. It checks each status and one JSON field against a fresh database. Use [the collection](DeskFlow.postman_collection.json) in Postman to run its JavaScript against a local demo. Set `base` to the server origin and run in order. Creation supplies the ticket ID. The flow includes rejected writes, a customer follow-up, transfer, Nina's filtered queue, a second reply and closure. The final history contains eight events. HTTPX stops at the first mismatch and marks later steps blocked.

## Time, storage and concurrency

First response runs continuously from creation. Urgent tickets allow 900 seconds, normal 3600 and low 14400. At the exact deadline the unanswered state is pending and a reply meets the target. One second later these become overdue and late. A claim, comment or transfer cannot stop the clock. Later replies and reopening preserve the first result.

Run the SQL checks against a disposable test database. Use `python -m pytest tests/test_storage.py -v` for controlled timestamps and deliberately inconsistent fixtures.

| Query | Independent check |
|---|---|
| [first_response.sql](sql/first_response.sql) | Select the earliest reply by event version, derive elapsed seconds and compare all three priorities with API results, including a backwards clock correction. |
| [response_mismatches.sql](sql/response_mismatches.sql) | Compare stored and recorded timestamps, including missing values. An unanswered ticket with both values null is valid. |
| [version_gaps.sql](sql/version_gaps.sql) | Require event versions 1 through the current version. Confirm the query flags damaged histories. |
| [queue.sql](sql/queue.sql) | Group by owner and state, including unassigned work. |

Simulate event write failures on creation, reply and transfer. Verify that neither the ticket nor its history changes. Start an old schema twice to check that adding the transfer target preserves existing events.

[Concurrent tests](../tests/test_concurrent.py) synchronize two HTTP threads on the same ticket version. Race Mark and Nina for 25 new tickets. Also race transfer against reply and comment against resolution. Require one HTTP 200, one 409 `stale` and one committed event for each pair.

## Read the report

Open `artifacts/DeskFlow-QA.html` after `qa.check`. The runner removes its previous result files before starting. Stage cards show outcomes, durations, process exit codes and validation errors. Review failed or skipped cases with the result filter. Check the original assertion in the RC1 cards, inspect request paths and field values, or follow a manual case to its corresponding automated check. The HTML embeds the data and works offline.

Accept a full run only when every requested stage passes, the current suite has no failures or skips and all 15 requests and 17 browser scenarios pass. The temporary RC1 copy must fail exactly the four named checks in [defects.json](defects.json). A missing or malformed required artifact can fail the stage even when its process exits successfully. A stage marked *not requested* contributes no evidence.

CI isolates Python and browser jobs. Use the full local command for one combined report. Standalone replay commands update individual files. Rerun the full command before taking a new snapshot.

The suite excludes sustained load, production authentication, email delivery, physical devices and other browser engines. Coverage measures Python statements and branches in `desk`. It does not measure browser behavior or prove that every business rule is correct.
