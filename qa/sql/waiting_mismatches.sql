-- Scan backwards in event order to identify messages with no later agent reply.
WITH events AS (
    SELECT ticket_id, version, happened_at, kind,
           COUNT(*) FILTER (WHERE kind='reply') OVER (
               PARTITION BY ticket_id ORDER BY version DESC
           ) AS replies
    FROM history
), oldest AS (
    SELECT ticket_id, MIN(version) AS version
    FROM events WHERE replies=0 AND kind IN ('create','comment') GROUP BY ticket_id
)
SELECT t.id, t.waiting_since AS stored, h.happened_at AS expected
FROM tickets AS t
LEFT JOIN oldest AS o ON o.ticket_id=t.id AND t.state IN ('new','working')
LEFT JOIN history AS h ON h.ticket_id=o.ticket_id AND h.version=o.version
WHERE t.waiting_since IS NOT h.happened_at ORDER BY t.id;
