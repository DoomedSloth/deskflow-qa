-- IS NOT detects a missing timestamp on either side while accepting two NULLs.
WITH responses AS (
 SELECT t.id, t.first_response AS stored,
        (SELECT h.happened_at FROM history AS h
         WHERE h.ticket_id=t.id AND h.kind='reply' ORDER BY h.version LIMIT 1) AS recorded
 FROM tickets AS t
)
SELECT id, stored, recorded FROM responses WHERE stored IS NOT recorded ORDER BY id;
