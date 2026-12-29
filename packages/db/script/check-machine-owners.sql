-- Run before the machine migration. Both counts must be zero.
BEGIN READ ONLY;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '60s';
SELECT
  (SELECT count(*) FROM agent_session s JOIN brain b ON b.id = s.brain_id
   WHERE (s.organization_id, s.space_id) <> (b.organization_id, b.space_id)) AS mismatched_chat_owners,
  (SELECT count(*) FROM brain b JOIN environment e ON e.id = 'env_' || substr(b.id, 5)) AS conflicting_machines;
COMMIT;
