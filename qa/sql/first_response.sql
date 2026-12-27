-- Calculate first response time from the actual replies in the ticket history.
WITH delays AS (
 SELECT t.id, MIN(h.happened_at)-t.created_at AS seconds,
        CASE t.priority WHEN 'urgent' THEN 900 WHEN 'normal' THEN 3600 ELSE 14400 END AS limit_s
 FROM tickets AS t JOIN history AS h ON t.id=h.ticket_id AND h.kind='reply'
 GROUP BY t.id
)
SELECT id, seconds, CASE WHEN seconds<=limit_s THEN 'met' ELSE 'late' END FROM delays ORDER BY id;
