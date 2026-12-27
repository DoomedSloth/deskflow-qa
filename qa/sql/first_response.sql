-- Event versions preserve reply order even if the server clock moves backwards.
WITH first_reply AS (
 SELECT ticket_id, MIN(version) AS version FROM history WHERE kind='reply' GROUP BY ticket_id
), delays AS (
 SELECT t.id, h.happened_at-t.created_at AS seconds,
        CASE t.priority WHEN 'urgent' THEN 900 WHEN 'normal' THEN 3600 ELSE 14400 END AS limit_s
 FROM first_reply AS r JOIN tickets AS t ON t.id=r.ticket_id
 JOIN history AS h ON h.ticket_id=r.ticket_id AND h.version=r.version
)
SELECT id, seconds, CASE WHEN seconds<=limit_s THEN 'met' ELSE 'late' END FROM delays ORDER BY id;
