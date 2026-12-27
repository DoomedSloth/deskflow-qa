SELECT COALESCE(assignee,'unassigned') AS owner, state, COUNT(*)
FROM tickets GROUP BY owner, state ORDER BY owner, state;
