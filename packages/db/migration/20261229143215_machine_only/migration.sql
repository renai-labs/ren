-- Drizzle stopped naming the old columns in the previous release. Drop them once all servers use the new tables.
-- A save locks the brain before its chat. Never queue behind a save with any other table locked.
-- Release the whole attempt before sleeping, even when autovacuum holds the table. Leave vacuum running.
-- A server that still uses the old tables would fail at each request after the drop, and equal copies do not show that
-- none runs. Such a server connects as "@effect/sql-pg", the default name of its client. A later one connects as "ren".
-- So wait until the last old one is gone, or refuse and drop nothing. The view is a snapshot until it is cleared.
-- All migrations of a deploy share one transaction. When an earlier one already locked these tables, each request of the
-- old server waits for this transaction, and that server ends only after the deploy. So then refuse without a wait.
DO $$
DECLARE
  has_older_server boolean;
  holds_tables boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM pg_locks
    WHERE pid = pg_backend_pid() AND granted AND mode IN ('ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock')
      AND relation IN ('brain'::regclass, 'machine'::regclass, 'session_hand'::regclass, 'space'::regclass,
        'environment'::regclass, 'session_environment'::regclass)
  ) INTO holds_tables;
  FOR attempt IN 1..120 LOOP
    PERFORM pg_stat_clear_snapshot();
    SELECT EXISTS (
      SELECT 1 FROM pg_stat_activity
      WHERE datname = current_database() AND application_name = '@effect/sql-pg' AND pid <> pg_backend_pid()
    ) INTO has_older_server;
    IF has_older_server AND holds_tables THEN
      RAISE EXCEPTION 'A server that still uses the old tables is connected, and this migration came in the same deploy as an earlier one. Deploy the release before this one alone first, or stop all servers.';
    END IF;
    IF NOT has_older_server THEN
      BEGIN
        LOCK TABLE brain, machine, agent_session, session_hand, space, machine_template, environment_template,
          environment, session_environment IN ACCESS EXCLUSIVE MODE NOWAIT;
        -- An older server can have connected since the look above. This gives the locks back and looks again.
        PERFORM pg_stat_clear_snapshot();
        IF EXISTS (
          SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND application_name = '@effect/sql-pg' AND pid <> pg_backend_pid()
        ) THEN
          RAISE lock_not_available;
        END IF;
        IF current_setting('server_version_num')::integer >= 170000 THEN
          PERFORM set_config('transaction_timeout', '10s', true);
        END IF;
        RETURN;
      EXCEPTION WHEN lock_not_available THEN
        NULL;
      END;
    END IF;
    IF attempt < 120 THEN PERFORM pg_sleep(0.5); END IF;
  END LOOP;
  IF has_older_server THEN
    RAISE EXCEPTION 'A server that still uses the old tables is connected. Finish the deploy of the release before this one first.';
  END IF;
  RAISE EXCEPTION 'The tables of the machine_only migration stayed locked by other transactions in 120 tries';
END $$;
--> statement-breakpoint
-- Repeat the comparison while writers are excluded. Only the new tables record a machine's phase_since and a hand's folder.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM space WHERE environment_template_id IS DISTINCT FROM hand_template_id) OR EXISTS (
    SELECT 1 FROM agent_session s LEFT JOIN brain b ON b.id = s.brain_id
    WHERE (s.organization_id, s.space_id) IS DISTINCT FROM (b.organization_id, b.space_id)
  ) OR EXISTS (
    SELECT 1 FROM brain WHERE machine_id IS DISTINCT FROM 'mch_' || substr(id, 5)
  ) THEN
    RAISE EXCEPTION 'Chat, brain or space assignments disagree. Check the copies before dropping the old tables.';
  END IF;
  IF EXISTS (
    WITH previous AS (
      SELECT 'mch_' || substr(b.id, 5) AS id, 'brain' AS kind, 'env_' || substr(b.id, 5) AS old_id,
        b.organization_id, b.space_id, t.id AS template_id, b.provider, b.binding, b.url, b.image, b.image_template,
        NULL::jsonb AS target, b.bundles, b.egress, b.network_hosts, b.phase, b.generation, b.run_epoch,
        b.keep_alive_until, b.last_active_at, b.last_progress_at, b.unanswered_since, b.failures, b.failure,
        b.retry_at, b.retries, b.lost_at, b.created_at
      FROM brain b LEFT JOIN machine_template t ON t.id = b.image_template ->> 'environmentTemplateId'
      UNION ALL
      SELECT 'mch_' || substr(e.id, 5), 'hand', e.id, t.organization_id, e.space_id, e.environment_template_id,
        t.provider, e.binding, e.url, e.image, e.image_template, e.target, e.bundles, e.egress, e.network_hosts,
        e.phase, e.generation, e.run_epoch, e.keep_alive_until, e.last_active_at, e.last_progress_at,
        e.unanswered_since, e.failures, e.failure, e.retry_at, e.retries, NULL, e.created_at
      FROM environment e LEFT JOIN machine_template t ON t.id = e.environment_template_id
    )
    SELECT 1 FROM previous p FULL JOIN machine m ON m.id = p.id
    WHERE (p.kind, p.old_id, p.organization_id, p.space_id, p.template_id, p.provider, p.binding, p.url, p.image,
      ren_template_key(p.image_template, 'environmentTemplateId', 'machineTemplateId'),
      ren_template_key(p.target, 'environmentTemplateId', 'machineTemplateId'), p.bundles, p.egress, p.network_hosts,
      p.phase, p.generation, p.run_epoch, p.keep_alive_until, p.last_active_at, p.last_progress_at,
      p.unanswered_since, p.failures, p.failure, p.retry_at, p.retries, p.lost_at, p.created_at)
    IS DISTINCT FROM (m.kind, m.old_id, m.organization_id, m.space_id, m.template_id, m.provider, m.binding,
      m.url, m.image, m.image_template, m.target, m.bundles, m.egress, m.network_hosts, m.phase, m.generation,
      m.run_epoch, m.keep_alive_until, m.last_active_at, m.last_progress_at, m.unanswered_since, m.failures,
      m.failure, m.retry_at, m.retries, m.lost_at, m.created_at)
  ) THEN
    RAISE EXCEPTION 'Machine copies disagree. Check the copies before dropping the old tables.';
  END IF;
  -- Retention can leave an old assignment without a chat. A leaving hand belongs only to the new table.
  IF EXISTS (
    WITH live AS (
      SELECT h.*, s.space_id AS chat_space, s.organization_id AS chat_org
      FROM session_environment h JOIN agent_session s ON s.id = h.session_id
    )
    SELECT 1 FROM live o FULL JOIN (SELECT * FROM session_hand WHERE state = 'current') h USING (session_id)
    LEFT JOIN machine_template t ON t.id = h.template_id LEFT JOIN machine m ON m.id = h.machine_id
    WHERE o.space_id IS DISTINCT FROM o.chat_space OR t.organization_id IS DISTINCT FROM o.chat_org
       OR (h.machine_id IS NOT NULL AND (m.kind IS DISTINCT FROM 'hand' OR m.space_id <> o.chat_space
         OR m.template_id IS DISTINCT FROM h.template_id OR m.organization_id IS DISTINCT FROM o.chat_org))
       OR (o.session_id, o.environment_template_id, 'mch_' || substr(o.environment_id, 5),
           ren_template_key(o.target, 'environmentTemplateId', 'machineTemplateId'), o.reserved_until, o.created_at)
          IS DISTINCT FROM (h.session_id, h.template_id, h.machine_id, h.target, h.reserved_until, h.created_at)
  ) THEN
    RAISE EXCEPTION 'Hand assignments disagree. Check the copies before dropping the old tables.';
  END IF;
END $$;
--> statement-breakpoint
-- The previous server locks both rows on a save. Its stop must take them in the same order.
CREATE OR REPLACE FUNCTION ren_lock_machine(machine text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM brain b WHERE b.id = 'brn_' || substr(ren_lock_machine.machine, 5) FOR NO KEY UPDATE;
  PERFORM 1 FROM machine m WHERE m.id = ren_lock_machine.machine FOR NO KEY UPDATE;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ren_lock_session_hands(sessions text[], no_wait boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF no_wait THEN
    PERFORM 1 FROM agent_session s WHERE s.id = ANY (sessions) ORDER BY s.id FOR NO KEY UPDATE NOWAIT;
  ELSE
    PERFORM 1 FROM agent_session s WHERE s.id = ANY (sessions) FOR NO KEY UPDATE;
  END IF;
  PERFORM 1 FROM session_hand h WHERE h.session_id = ANY (sessions) AND h.state = 'current' ORDER BY h.session_id FOR NO KEY UPDATE;
END $$;
--> statement-breakpoint
DROP TRIGGER ren_new_chat ON agent_session;
--> statement-breakpoint
DROP TRIGGER ren_machine_to_old ON machine;
--> statement-breakpoint
DROP TRIGGER ren_machine_to_old_delete ON machine;
--> statement-breakpoint
DROP TRIGGER ren_hand_to_session_environment ON session_hand;
--> statement-breakpoint
DROP TRIGGER ren_hand_to_session_environment_insert ON session_hand;
--> statement-breakpoint
DROP TRIGGER ren_brain_to_machine ON brain;
--> statement-breakpoint
DROP TRIGGER ren_space_hand_template ON space;
--> statement-breakpoint
DROP TABLE session_environment;
--> statement-breakpoint
DROP TABLE environment;
--> statement-breakpoint
DROP VIEW environment_template;
--> statement-breakpoint
DROP FUNCTION ren_machine_to_old, ren_hand_to_session_environment, ren_brain_to_machine, ren_environment_to_machine,
  ren_session_environment_to_hand, ren_new_chat, ren_space_hand_template, ren_template_key;
--> statement-breakpoint
ALTER TABLE brain DROP COLUMN provider, DROP COLUMN binding, DROP COLUMN url, DROP COLUMN image,
  DROP COLUMN image_template, DROP COLUMN bundles, DROP COLUMN egress, DROP COLUMN network_hosts, DROP COLUMN phase,
  DROP COLUMN generation, DROP COLUMN run_epoch, DROP COLUMN keep_alive_until, DROP COLUMN last_active_at,
  DROP COLUMN last_progress_at, DROP COLUMN unanswered_since, DROP COLUMN failures, DROP COLUMN failure,
  DROP COLUMN retry_at, DROP COLUMN retries, DROP COLUMN lost_at;
--> statement-breakpoint
ALTER TABLE space DROP COLUMN environment_template_id;
