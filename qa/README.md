# DeskFlow test plan

[Project overview](../README.md) · [Manual cases](manual.csv) · [Defect records](defects.json) · [Saved results](../evidence/README.md)

## Run the checks

Use the [project setup](../README.md#quick-start) and activate the virtual environment from the repository root. Start with the smallest suite that exercises the change.

| Command | Scope |
|---|---|
| `python -m pytest -m smoke -q` | Critical flows, queue visibility and competing claims |
| `python -m pytest -m db -q` | SQLite audits, rollback and migration |
| `python -m pytest -m concurrency -q` | Two concurrent HTTP clients on loopback |
| `python -m qa.check --baseline --collection` | Current pytest suite, branch coverage, seeded defects and 22 HTTPX requests |
| `python -m qa.browser -g U11` | One browser scenario after [Playwright setup](../README.md#browser-tests) |
| `python -m qa.check --baseline --collection --ui` | Full local report including all browser scenarios |
| `python -m qa.summary` | Markdown summary of available artifacts |

The suite currently has 173 pytest cases, including parameter combinations and seven regression cases. Playwright runs 60 scenarios in isolated demos. Review the 109 [manual cases](manual.csv) separately. Their links identify related automated checks. Record manual outcomes with the build, profile, browser and evidence when executing them.

## Release risks

| Priority | Risk | What to verify |
|---|---|---|
| P0 | A customer sees another customer's data | Check direct reads, search by exact ID, empty results and aggregate counters. Delay an old queue response while changing filters. |
| P0 | An update disappears or an action happens twice | Compare the attempted version, response, persisted ticket and event sequence. Ensure all three competing action pairs have exactly one winner. |
| P0 | The wrong agent responds or a follow-up is ignored | Transfer an unanswered comment, reject the former owner and block resolution until a reply. Inspect both profiles' histories. |
| P0 | A faulty run appears successful | Check stage exit codes and artifacts. Inject missing files, empty coverage, a failed browser item or a failed middle request. |
| P0 | A practice request changes the desk or hides a bad write | Compare the main queue before and after the lab request. Inspect a successful DF-03 reply against the event history. |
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

`GET /api/queue` returns `items`, the filtered count `total` before pagination and profile-wide `stats` (total, new, working, overdue, waiting). Search `q` accepts a case-insensitive subject substring or exact number such as `%2312` for ticket #12. Percent and underscore are literal. Combine `state`, `priority`, `sla` and agent-only `scope=mine` or `scope=unassigned`. Customer scope requests return 403. Unknown filters and invalid bounds return 422.

The default page has 25 items, newest ID first. Check `limit` from 1 to 100 and non-negative `offset`. With `sort=deadline`, unanswered tickets come first in ascending deadline order. Newer IDs break ties. Answered tickets follow in descending ID order. The legacy `GET /api/tickets` list keeps its previous fields.

### Waiting for a reply

API 1.6 exposes `waiting_since` on queue items and full tickets. It is the timestamp (Unix seconds) of the first creation or customer comment after the latest agent reply, ordered by event version. If no such event exists, the value is null. A new customer message can start a wait on a ticket that already met its first response SLA. Later comments, claims and transfers preserve the start. A reply ends the wait. Reopening alone leaves it cleared.

Use `needs_reply=true` to see current waits and `false` for the complement. Omit the filter to see both. With `sort=waiting`, the earliest start comes first, nulls last and higher IDs first among ties. Verify `stats.waiting` on each profile before and after filtering. Its scope is the whole visible queue. Check that another customer's ticket cannot affect that counter.

### HTTP collection

Run `python -m qa.collection` for a standalone HTTPX replay. It checks each status and one JSON field against a fresh database. Use [the collection](DeskFlow.postman_collection.json) in Postman to run its JavaScript against a local demo. Set `base` to the server origin and run in order. Creation supplies the ticket ID. The flow includes rejected writes, a customer follow-up, transfer, Nina's filtered queue, a second reply and closure. Exact ID searches verify that the wait follows the handoff, stays private to the customer and disappears on reply. The final history contains eight events. HTTPX stops at the first mismatch and marks later steps blocked.

## Time, storage and concurrency

First response runs continuously from creation. Urgent tickets allow 900 seconds, normal 3600 and low 14400. At the exact deadline the unanswered state is pending and a reply meets the target. One second later these become overdue and late. A claim, comment or transfer cannot stop the clock. Later replies and reopening preserve the first result.

Run the SQL checks against a disposable test database. Use `python -m pytest tests/test_storage.py -v` for controlled timestamps and deliberately inconsistent fixtures.

| Query | Independent check |
|---|---|
| [first_response.sql](sql/first_response.sql) | Select the earliest reply by event version, derive elapsed seconds and compare all three priorities with API results, including a backwards clock correction. |
| [response_mismatches.sql](sql/response_mismatches.sql) | Compare stored and recorded timestamps, including missing values. An unanswered ticket with both values null is valid. |
| [waiting_mismatches.sql](sql/waiting_mismatches.sql) | Compare stored waiting times with the first unanswered customer message in version order, including missing and spurious values. |
| [version_gaps.sql](sql/version_gaps.sql) | Require event versions 1 through the current version. Confirm the query flags damaged histories. |
| [queue.sql](sql/queue.sql) | Group by owner and state, including unassigned work. |

Simulate event write failures on creation, reply and transfer. Verify that neither the ticket nor its history changes. Start an old schema twice to check that adding the transfer target and rebuilding waiting timestamps preserve existing events.

[Concurrent tests](../tests/test_concurrent.py) synchronize two HTTP threads on the same ticket version. Race Mark and Nina for 25 new tickets. Also race transfer against reply and comment against resolution. Require one HTTP 200, one 409 `stale` and one committed event for each pair.

## Browser timing checks

Use `python -m qa.browser -g "U18|U19"` for delayed responses. U18 holds the catalog request while typing into search. U19 holds mobile ticket details and checks focus and visibility after loading. Both control response order without fixed sleeps. U20 checks waiting filters and ordering on a narrow screen. U21 follows a customer comment across a transfer and reply.

## QA Playground

Run `python -m pytest tests/test_playground.py -v` and `python -m qa.browser playground.spec.js`. The [API tests](../tests/test_playground.py) control the defect selection and elapsed time. The [browser checks](../tests/ui/playground.spec.js) use real session responses and read back committed history.

| Scenario | Stable | Buggy |
|---|---|---|
| TC-042 | One winner and one 409 stale response | Same claim rule |
| DF-01 | At 10:15 the urgent first reply meets its target | The reply is late |
| DF-02 | Resolution without a reply returns 409 answer | Resolution succeeds |
| DF-03 | A second reply at 11:30 preserves the first reply at 10:30 | The first response changes to 11:30 |
| DF-04 | Mark still owns the reopened ticket | No assignee remains |

**Challenge** selects one defect for the session. Run all four probes, resetting the ticket between them. U28 infers the only deviation and submits it once. Separate API checks force each possible selection, submit an incorrect guess and confirm that a second submission returns 409 `checked`, even after reset. The intentional training failures are independent of the four mutations in the RC1 comparison.

### Session contracts

- `POST /api/lab` takes `mode` (stable, buggy or challenge). A successful response contains the ID, mode, virtual time and a null ticket. `GET /api/lab/{id}` returns the current snapshot.
- Under that session, `POST /tickets` and `POST /tickets/{key}/actions` use the same profiles and input fields as the desk. A second ticket returns 409 `exists`. Verify two labs and the regular desk independently, even when numeric IDs match.
- `POST /clock` accepts integer `seconds` values 1, 900, 3600 or 86400. Floats, booleans, strings and other increments return 422. `POST /reset` clears the ticket and restores 10:00 UTC on 1 January 2026. A delayed claim on the old ticket ID must return 404 `missing` and preserve the new ticket at version 1.
- `POST /check` takes a `case_id` from DF-01 through DF-04. Only Challenge permits it. The response gives the correctness and selected defect.
- `DELETE /api/lab/{id}` returns 204 when idle or 409 `busy` during use. The per-process limit is 32 sessions (429 `capacity`). After 30 idle minutes the session returns 404 `session`. Expiration uses elapsed real time, independent of the virtual clock.

U22 checks both claim responses and the displayed SQLite events. U23–U26 compare the four rules across modes. U27 verifies the manual verdict, notes and redacted download. U29 recovers from a 503 startup error. U30 crosses the deadline by one second at 390 × 844. Manual cases M46–M60 link to these checks and related API tests. Reports exported from the lab describe one practice run. They never add a manual pass to the automated suite.

## QA workspace

Use `python -m pytest tests/test_workspace.py -v` and `python -m qa.browser workspace.spec.js`. [M61–M75](manual.csv) cover the catalog, runs, defect lifecycle, search and interface settings. Workspace data uses separate SQLite tables in the local desk database. No profile is required for `/api/qa`. Use fictional records only.

| Contract or risk | Acceptance checks |
|---|---|
| Catalog and migration | `GET /api/qa/cases` includes the seeded codes. Create with POST, edit with PUT on the case ID and supply the version. Restart twice and verify that imports add only missing codes. U40 verifies that changing language preserves the original version for stale-write detection. |
| Immutable run scope | `POST /api/qa/runs` takes 1–200 distinct existing case IDs, name and release. U31 edits a catalog case after creating a run. Verify the frozen expected result and version. |
| Results and comparisons | PUT a result to `/api/qa/runs/{id}/results/{case_id}` with notes, status and version. POST to `/finish` only after all pending items are resolved. Reject subsequent edits. U32 compares changed results, versions, additions and removals by case ID. |
| Evidence and defect links | U33 creates a defect from a failed item and downloads a report with its ID, notes and case version. Reject duplicate links. Confirm that concurrent submissions cannot both win and that failed writes roll back. |
| Playground handoff | U34 runs DF-02 in Buggy, chooses Fail, inspects the M54 draft, saves it and checks the Stable response before closure. The draft is consumed on navigation. No session ID enters the saved defect. |
| Retest | `POST /api/qa/defects/{id}/transition` appends versioned history. From open, move through in_progress, fixed and retest. Both closed and reopened require a note. U35 verifies reopening and persisted history. Prior run results stay unchanged. |
| Navigation and preferences | U36 checks case selection and a completed run at 390 × 844. U37 verifies language and theme persistence across pages. Record content stays unchanged. |
| Global search | `GET /api/qa/search?q=...` returns up to five records per QA category. U38 checks that ticket results use the selected customer and open the correct ticket. U39 checks that QA results remain available during a ticket endpoint failure. |

The automated report uses the repository CSV and test artifacts. It does not import outcomes entered in the local workspace. Manual results and downloadable run reports belong to their own recorded runs.

## Dashboard and release analytics

Run `python -m pytest tests/test_analytics.py -v` and `python -m qa.browser analytics.spec.js`. Manual cases M76–M91 cover the API and browser checks. The browser fixtures use real QA records in a temporary database. The optional [sample generator](../README.md#dashboard-and-release-analytics) is independent of the automated results.

| Risk | Acceptance check |
|---|---|
| A dashboard presents invented results | Start with the seeded catalog and no runs. Distinguish references from executions. Refresh without navigating. Check the latest completed run, active count and up to eight recent events. Zero seconds is a valid duration. |
| Inconsistent defect counts | Count every status except closed as open, including fixed and retest. Severity and critical totals include open work only. The status distribution includes closed records. |
| Reruns inflate the denominator | Group finished runs by exact release label. Order by completion timestamp and then run ID. Keep the latest result per case, including blocked and skipped. An unfinished run cannot replace a completed result. |
| Rounding changes the delta | Compare 1/3 and 2/3. The displayed rates are 33.3% and 66.7%. Their unrounded difference displays as +33.3 percentage points. An empty denominator displays a dash. |
| Changes are misclassified | Match IDs across releases. Separate regressions, fixes, additions, removals, other status changes and revisions. A removed case has no target result. A skipped case has an explicit recorded status. Check revised expectations before attributing a regression to the application. |
| The export disagrees with the source | Filter the comparison, then check all cases in the selected pair in Markdown. Inspect frozen titles, case versions and source run links. Private notes stay out of analytics. |

`GET /api/qa/analytics` reads one transactional snapshot. U41–U49 also cover a single release, keyboard trend selection, a temporary 503 error, Russian labels and a 390 px dark layout.

## API Studio and SQL Inspector

Run `python -m pytest tests/test_studio.py -v` for the query contract and `python -m qa.browser studio.spec.js` for U50–U60. Manual cases M92–M109 link to these checks.

The editor sends real requests to one temporary lab. A malformed body stays in the editor. A valid but incomplete create body reaches the server and returns 422. Replaying a successful claim with the old version must return 409 without appending another event. Compare the selected expected status with the actual response independently of the SQL verdict.

`GET /api/lab/{id}/inspect?view=ticket` reads one transaction. Each response includes the SQL, columns, rows, truncation flag, virtual clock, ticket ID and version. Only five fixed views are available. An unknown view or extra query parameter returns 422. A missing session returns 404.

| View | Expected result |
|---|---|
| `ticket` (default) | Current ticket fields with explicit null values |
| `history` | Latest 100 events by descending version, with a warning when older events are omitted |
| [`versions`](sql/version_gaps.sql) | Discrepancies between the stored version and event sequence |
| [`response`](sql/response_mismatches.sql) | Discrepancies between the stored first response and the first reply by version |
| [`waiting`](sql/waiting_mismatches.sql) | Discrepancies between the stored wait and the earliest unanswered customer event |

Zero audit rows mean success only when a ticket exists. Use **Run DF-03** on an empty session to compare Stable with Buggy. In Buggy, two successful replies produce a one-hour discrepancy. Verify both raw timestamps in the downloaded JSON. Session identifiers must stay out of responses displayed in the editor and exports. The export still contains submitted text. U60 checks that a DF-03 finding preselects M55 with both timestamps and that the workspace stays empty until Save.

## Read the report

Open `artifacts/DeskFlow-QA.html` after `qa.check`. The runner removes its previous result files before starting. Stage cards show outcomes, durations, process exit codes and validation errors. Review failed or skipped cases with the result filter. Check the original assertion in the RC1 cards, inspect request paths and field values, or follow a manual case to its corresponding automated check. The HTML embeds the data and works offline.

### Manual case links

Each row in [manual.csv](manual.csv) has a unique ID and one test reference. Use the base pytest function name or a Playwright ID such as `U18`. Several cases may point to the same test. A linked pytest result passes only when every parameter passes. A failure takes precedence over a skip.

The report checks references against observed outcomes. Duplicate case IDs, missing references, ambiguous matches and absent targets in a completed suite produce diagnostics and a nonzero exit. Unrequested browser tests and absent tests in a filtered pytest run show *not run*. The runner treats pytest as potentially filtered when `PYTEST_ADDOPTS` is set. Clear it for a full reference audit. See `run.json` under `links` or run `python -m qa.summary`. These counts measure links to automated results. They never certify manual execution.

Accept a full run only when every requested stage passes, the current suite has no failures or skips and all 22 requests and 60 browser scenarios pass, and all 109 manual references match. The temporary RC1 copy must fail exactly the four named checks in [defects.json](defects.json). A missing or malformed required artifact can fail the stage even when its process exits successfully. A stage marked *not requested* contributes no evidence.

CI isolates Python and browser jobs. Use the full local command for one combined report. Standalone replay commands update individual files. Rerun the full command before taking a new snapshot.

The suite excludes sustained load, production authentication, email delivery, physical devices and other browser engines. Coverage measures Python statements and branches in `desk`. It does not measure browser behavior or prove that every business rule is correct.
