-- Report gaps and inconsistencies in ticket version history.
SELECT t.id FROM tickets AS t LEFT JOIN history AS h ON h.ticket_id=t.id
GROUP BY t.id, t.version
HAVING COUNT(h.version)<>t.version OR MIN(h.version)<>1 OR MAX(h.version)<>t.version;
