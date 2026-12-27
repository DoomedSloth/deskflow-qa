# DeskFlow test plan

[Project overview](../README.md) · [Test cases](manual.csv) · [Defect records](defects.json) · [Results](../evidence/README.md)

## Roles and workflow

Customers `ira` and `oleg` can read only their own tickets. Agents `mark` and `nina` share a queue. The API records each successful action in the history. Versions start at 1 and increase by one after each successful change.

| Starting state | Action | Allowed role | Expected result |
|---|---|---|---|
| No ticket | Create | Customer | HTTP 201, state `new` |
| `new` | `claim` | Agent | Assign the agent and move to `working` |
| `working` | `reply` | Assigned agent | Record a message and keep the state |
| `working` | `resolve` | Assigned agent after replying | Move to `resolved` |
| `resolved` | `reopen` | Original customer | Return to `working` with the same agent |
| `resolved` | `close` | Original customer | Move to `closed` |
| `closed` | Any further action | Neither role | Reject the action and leave the history unchanged |

Each action includes the version the caller read. If another agent has changed the ticket, an otherwise authorized claim with the old version must return HTTP 409 and code `stale`. Rejected actions must leave both tables unchanged. Run the [version audit](sql/version_gaps.sql) to detect gaps or an inconsistent event count.

## First response SLA

The clock runs continuously. The deadline is 15 minutes for urgent tickets, 60 minutes for normal tickets and 4 hours for low-priority tickets. Claiming a ticket does not count as a reply. The first reply determines the SLA result for the rest of the ticket's lifetime.

| Time relative to the deadline | Still waiting | First reply arrives |
|---|---|---|
| One second before | `pending` | `met` |
| Exactly at the deadline | `pending` | `met` |
| One second after | `overdue` | `late` |

The [first response query](sql/first_response.sql) calculates elapsed time from the history independently of the stored timestamp. The [queue summary](sql/queue.sql) groups tickets by assignee and state.

## Test sequence and acceptance criteria

1. Run the smoke tests for ticket creation, ownership, resolution and reopening.
2. Run the business rules, API and SQLite tests. Exercise field boundaries, invalid inputs, forbidden actions and the rollback path. Run the `concurrency` marker to check competing claims.
3. Run Playwright and review the [18 manual cases](manual.csv). P0 covers data integrity and critical flows. P1 covers validation and persistence. P2 covers usability. Use the clock fixture to reproduce exact deadlines.
4. For a failure, capture the profile, submitted and stored versions, request body, HTTP response and matching history. Reproduce the four seeded defects with `python -m qa.check --baseline`.
5. Accept the automated run only when the current build passes every check and the SQL results agree with the API. Only the temporary RC1 copy may produce the expected failures.

## Limits

The saved run excludes sustained load, production authentication, email delivery, physical mobile devices and non-Chromium browser engines. Manual cases are ready for execution. Their pass rates have not been measured.
