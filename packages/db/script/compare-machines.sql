-- Compares the old tables with machine, session_hand and space.hand_template_id, and lists each row that differs.
-- No row: the two are equal. Run it before a merge that reads the new tables, and before the one that drops the old:
--
--   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f packages/db/script/compare-machines.sql
--
-- It only reads, at one moment for all tables, and never waits long for a lock. It names the columns that differ and
-- never prints a value, because a binding can hold a secret. It lists at most 200 rows; `total` counts all of them.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '2s';
WITH old_row AS (
  SELECT 'machine' AS in_table, 'mch_' || substr(b.id, 5) AS id, jsonb_build_object(
    'kind', 'brain', 'old_id', 'env_' || substr(b.id, 5), 'organization_id', b.organization_id, 'space_id', b.space_id,
    'template_id', t.id, 'provider', b.provider, 'binding', b.binding, 'url', b.url, 'image', b.image,
    'image_template', ren_template_key(b.image_template, 'environmentTemplateId', 'machineTemplateId'), 'target', NULL,
    'bundles', b.bundles, 'egress', b.egress, 'network_hosts', b.network_hosts, 'phase', b.phase,
    'generation', b.generation, 'run_epoch', b.run_epoch, 'keep_alive_until', b.keep_alive_until,
    'last_active_at', b.last_active_at, 'last_progress_at', b.last_progress_at, 'unanswered_since', b.unanswered_since,
    'failures', b.failures, 'failure', b.failure, 'retry_at', b.retry_at, 'retries', b.retries, 'lost_at', b.lost_at,
    'created_at', b.created_at) AS columns
  FROM brain b LEFT JOIN machine_template t ON t.id = b.image_template ->> 'environmentTemplateId'
  UNION ALL
  SELECT 'machine', 'mch_' || substr(e.id, 5), jsonb_build_object(
    'kind', 'hand', 'old_id', e.id, 'organization_id', t.organization_id, 'space_id', e.space_id,
    'template_id', t.id, 'provider', t.provider, 'binding', e.binding, 'url', e.url, 'image', e.image,
    'image_template', ren_template_key(e.image_template, 'environmentTemplateId', 'machineTemplateId'),
    'target', ren_template_key(e.target, 'environmentTemplateId', 'machineTemplateId'),
    'bundles', e.bundles, 'egress', e.egress, 'network_hosts', e.network_hosts, 'phase', e.phase,
    'generation', e.generation, 'run_epoch', e.run_epoch, 'keep_alive_until', e.keep_alive_until,
    'last_active_at', e.last_active_at, 'last_progress_at', e.last_progress_at, 'unanswered_since', e.unanswered_since,
    'failures', e.failures, 'failure', e.failure, 'retry_at', e.retry_at, 'retries', e.retries, 'lost_at', NULL,
    'created_at', e.created_at)
  FROM environment e JOIN machine_template t ON t.id = e.environment_template_id
  UNION ALL
  SELECT 'session_hand', h.session_id, jsonb_build_object(
    'space_id', h.space_id, 'template_id', h.environment_template_id, 'machine_id', 'mch_' || substr(h.environment_id, 5),
    'target', ren_template_key(h.target, 'environmentTemplateId', 'machineTemplateId'),
    'reserved_until', h.reserved_until, 'created_at', h.created_at)
  FROM session_environment h JOIN agent_session s ON s.id = h.session_id
  UNION ALL
  SELECT 'space', p.id, jsonb_build_object('hand_template_id', p.environment_template_id) FROM space p
  UNION ALL
  SELECT 'brain', b.id, jsonb_build_object('machine_id', 'mch_' || substr(b.id, 5)) FROM brain b
), new_row AS (
  SELECT 'machine' AS in_table, m.id, to_jsonb(m) - 'id' - 'phase_since' AS columns FROM machine m
  UNION ALL
  SELECT 'session_hand', h.session_id, (to_jsonb(h) - 'id' - 'session_id' - 'state' - 'folder') || jsonb_build_object('space_id', s.space_id)
  FROM session_hand h JOIN agent_session s ON s.id = h.session_id
  WHERE h.state = 'current'
  UNION ALL
  SELECT 'space', p.id, jsonb_build_object('hand_template_id', p.hand_template_id) FROM space p
  UNION ALL
  SELECT 'brain', b.id, jsonb_build_object('machine_id', b.machine_id) FROM brain b
)
SELECT in_table, id,
  CASE WHEN n.columns IS NULL THEN 'only in the old table' WHEN o.columns IS NULL THEN 'only in the new table'
    ELSE (SELECT string_agg(key, ', ' ORDER BY key) FROM jsonb_object_keys(o.columns || n.columns) AS key
          WHERE o.columns -> key IS DISTINCT FROM n.columns -> key) END AS difference,
  count(*) OVER () AS total
FROM old_row o FULL JOIN new_row n USING (in_table, id)
WHERE o.columns IS DISTINCT FROM n.columns
ORDER BY in_table, id
LIMIT 200;
COMMIT;
