-- Run before the machine migration. Only orphaned_assignments may be nonzero.
BEGIN READ ONLY;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '60s';
SELECT
  (SELECT count(*) FROM agent_session s JOIN brain b ON b.id = s.brain_id
   WHERE (s.organization_id, s.space_id) <> (b.organization_id, b.space_id)) AS mismatched_chat_owners,
  (SELECT count(*) FROM brain b JOIN environment e ON e.id = 'env_' || substr(b.id, 5)) AS conflicting_machines,
  count(*) FILTER (WHERE s.id IS NOT NULL AND (
    h.space_id <> s.space_id OR t.organization_id <> s.organization_id OR
    e.space_id <> s.space_id OR e.environment_template_id <> h.environment_template_id
  )) AS mismatched_hand_owners,
  count(*) FILTER (WHERE s.id IS NULL) AS orphaned_assignments,
  count(*) FILTER (WHERE h.created_at < s.created_at) AS assignments_before_chat
FROM session_environment h
LEFT JOIN agent_session s ON s.id = h.session_id
JOIN environment_template t ON t.id = h.environment_template_id
LEFT JOIN environment e ON e.id = h.environment_id;
COMMIT;
