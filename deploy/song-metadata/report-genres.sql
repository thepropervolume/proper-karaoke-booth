-- Count only current entities and accepted, rights-cleared genre associations.
-- Run from the separate song metadata database.
WITH current_catalog AS (
  SELECT e.entity_id, e.entity_kind
  FROM tpv_sm_entity e
  LEFT JOIN tpv_sm_karaoke_nerds k ON k.entity_id = e.entity_id
  WHERE k.entity_id IS NULL OR k.last_seen_run = (
    SELECT run_id FROM tpv_sm_seed_run
    WHERE source_key = 'karaoke-nerds'
    ORDER BY source_revision DESC LIMIT 1
  )
)
SELECT c.entity_kind, a.normalized_genre, COUNT(DISTINCT c.entity_id) AS entity_count
FROM current_catalog c
JOIN tpv_sm_assertion a ON a.entity_id = c.entity_id
WHERE a.field_name = 'genre'
  AND a.decision = 'accepted'
  AND a.reuse_scope = 'publishable'
  AND a.normalized_genre IS NOT NULL
  AND (a.rights_until IS NULL OR a.rights_until > UTC_TIMESTAMP(3))
GROUP BY c.entity_kind, a.normalized_genre
ORDER BY c.entity_kind, entity_count DESC, a.normalized_genre;
