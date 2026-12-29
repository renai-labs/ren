-- Written by hand, as each part below with a comment: regenerating this migration drops them, so add them again.
-- The generated migration also drops the tables environment and session_environment, the machine columns of brain and space.environment_template_id. They stay here, because a server from before this migration still uses them. A later migration drops them.
-- Takes every lock of this migration at once. A try gives all its locks back when it waits longer than 500 ms for one of the three, before Postgres looks for a deadlock, so a request of a running server goes on soon and is not the one that ends. Every tenth try waits 1.5 s for each, because Postgres stops an autovacuum that holds a table only after 1 s.
-- From then on requests wait. After 10 s Postgres ends the migration, and the running servers go on. Postgres 16 has no such limit.
DO $$
DECLARE
  previous_timeout text := current_setting('lock_timeout');
BEGIN
  FOR attempt IN 1..120 LOOP
    BEGIN
      PERFORM set_config('lock_timeout', CASE WHEN attempt % 10 = 0 THEN '1500ms' ELSE '500ms' END, true);
      LOCK TABLE machine, session_hand IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE space IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout', previous_timeout, true);
      IF current_setting('server_version_num')::integer >= 170000 THEN
        PERFORM set_config('transaction_timeout', '10s', true);
      END IF;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_sleep(0.5);
    END;
  END LOOP;
  RAISE EXCEPTION 'The tables of the machine_reads migration stayed locked by other transactions in 120 tries';
END $$;
--> statement-breakpoint
CREATE INDEX "space_hand_template_id_idx" ON "space" ("hand_template_id");--> statement-breakpoint
ALTER TABLE "space" DROP CONSTRAINT "space_hand_check", ADD CONSTRAINT "space_hand_check" CHECK (case "hand_placement" when 'remote' then "hand_template_id" is not null when 'colocated' then "hand_template_id" is null when 'none' then "hand_template_id" is null else false end);--> statement-breakpoint
-- Each write of machine and session_hand is copied to the old tables. The old row is always written or locked before the new one, as an older server does. So a new row goes there before it is in the new table, and a delete does too.
CREATE FUNCTION ren_machine_to_old() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM environment WHERE id = 'env_' || substr(OLD.id, 5);
    RETURN OLD;
  END IF;
  IF NEW.kind = 'brain' THEN
    UPDATE brain SET
      provider = NEW.provider, binding = NEW.binding, url = NEW.url, image = NEW.image,
      image_template = ren_template_key(NEW.image_template, 'machineTemplateId', 'environmentTemplateId'),
      bundles = NEW.bundles, egress = NEW.egress, network_hosts = NEW.network_hosts,
      phase = NEW.phase, generation = NEW.generation, run_epoch = NEW.run_epoch,
      keep_alive_until = NEW.keep_alive_until, last_active_at = NEW.last_active_at,
      last_progress_at = NEW.last_progress_at, unanswered_since = NEW.unanswered_since,
      failures = NEW.failures, failure = NEW.failure, retry_at = NEW.retry_at, retries = NEW.retries,
      lost_at = NEW.lost_at
    WHERE id = 'brn_' || substr(NEW.id, 5);
    RETURN NULL;
  END IF;
  INSERT INTO environment (id, environment_template_id, space_id, target)
  SELECT 'env_' || substr(NEW.id, 5), NEW.template_id, NEW.space_id,
         ren_template_key(NEW.target, 'machineTemplateId', 'environmentTemplateId')
  WHERE TG_OP = 'INSERT' ON CONFLICT (id) DO NOTHING;
  UPDATE environment SET
    binding = NEW.binding, url = NEW.url, image = NEW.image,
    image_template = ren_template_key(NEW.image_template, 'machineTemplateId', 'environmentTemplateId'),
    target = ren_template_key(NEW.target, 'machineTemplateId', 'environmentTemplateId'),
    bundles = NEW.bundles, egress = NEW.egress, network_hosts = NEW.network_hosts,
    phase = NEW.phase, generation = NEW.generation, run_epoch = NEW.run_epoch,
    keep_alive_until = NEW.keep_alive_until, last_active_at = NEW.last_active_at,
    last_progress_at = NEW.last_progress_at, unanswered_since = NEW.unanswered_since,
    failures = NEW.failures, failure = NEW.failure, retry_at = NEW.retry_at, retries = NEW.retries,
    created_at = NEW.created_at
  WHERE id = 'env_' || substr(NEW.id, 5);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER ren_machine_to_old AFTER INSERT OR UPDATE ON machine
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION ren_machine_to_old();
--> statement-breakpoint
CREATE TRIGGER ren_machine_to_old_delete BEFORE DELETE ON machine
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION ren_machine_to_old();
--> statement-breakpoint
CREATE FUNCTION ren_hand_to_session_environment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM session_environment WHERE session_id = OLD.session_id AND OLD.state = 'current';
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO session_environment (session_id, space_id, environment_template_id, environment_id, target, reserved_until, created_at)
    SELECT s.id, s.space_id, NEW.template_id, e.id,
           ren_template_key(NEW.target, 'machineTemplateId', 'environmentTemplateId'), NEW.reserved_until, NEW.created_at
    FROM agent_session s LEFT JOIN environment e ON e.id = 'env_' || substr(NEW.machine_id, 5)
    WHERE s.id = NEW.session_id AND NEW.state = 'current'
    ON CONFLICT (session_id) DO NOTHING;
    RETURN NEW;
  END IF;
  UPDATE session_environment SET
    environment_template_id = NEW.template_id,
    environment_id = (SELECT e.id FROM environment e WHERE e.id = 'env_' || substr(NEW.machine_id, 5)),
    target = ren_template_key(NEW.target, 'machineTemplateId', 'environmentTemplateId'), reserved_until = NEW.reserved_until
  WHERE session_id = NEW.session_id AND NEW.state = 'current';
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER ren_hand_to_session_environment AFTER UPDATE OR DELETE ON session_hand
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION ren_hand_to_session_environment();
--> statement-breakpoint
CREATE TRIGGER ren_hand_to_session_environment_insert BEFORE INSERT ON session_hand
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION ren_hand_to_session_environment();
--> statement-breakpoint
-- A transaction calls these before it writes a row of machine or session_hand that exists. They lock the old row first. NO KEY, because a foreign key check takes the new row first: with FOR UPDATE, a chat that gets a hand deadlocks with a write of that hand.
-- A call can resume in this function body after the old tables have been dropped. Check only after locking
-- brain or agent_session: even an empty result takes ROW SHARE until commit. The drop takes ACCESS EXCLUSIVE
-- on both before dropping either old table, so it cannot pass between the check and the old row lock.
CREATE FUNCTION ren_lock_machine(machine text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM brain b WHERE b.id = 'brn_' || substr(ren_lock_machine.machine, 5) FOR NO KEY UPDATE;
  IF to_regclass('environment') IS NOT NULL THEN
    PERFORM 1 FROM environment e WHERE e.id = 'env_' || substr(ren_lock_machine.machine, 5) FOR NO KEY UPDATE;
  END IF;
  PERFORM 1 FROM machine m WHERE m.id = ren_lock_machine.machine FOR NO KEY UPDATE;
END $$;
--> statement-breakpoint
CREATE FUNCTION ren_lock_session_hands(sessions text[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  -- The chat is still there between unbind and bind, when neither hand row can be locked.
  -- Shutdown and renewal can visit rows in any order. Never wait for the second row while holding the first.
  IF cardinality(sessions) > 1 THEN
    PERFORM 1 FROM agent_session s WHERE s.id = ANY (sessions) ORDER BY s.id FOR NO KEY UPDATE NOWAIT;
    IF to_regclass('session_environment') IS NOT NULL THEN
      PERFORM 1 FROM session_environment o WHERE o.session_id = ANY (sessions) ORDER BY o.session_id FOR NO KEY UPDATE NOWAIT;
    END IF;
  ELSE
    PERFORM 1 FROM agent_session s WHERE s.id = ANY (sessions) FOR NO KEY UPDATE;
    IF to_regclass('session_environment') IS NOT NULL THEN
      PERFORM 1 FROM session_environment o WHERE o.session_id = ANY (sessions) FOR NO KEY UPDATE;
    END IF;
  END IF;
  PERFORM 1 FROM session_hand h WHERE h.session_id = ANY (sessions) AND h.state = 'current' ORDER BY h.session_id FOR NO KEY UPDATE;
END $$;
