-- Take the lock or nothing: a server's save locks a brain, its machine and then a chat, and must never wait behind a migration that waits itself.
DO $$
BEGIN
  FOR attempt IN 1..120 LOOP
    BEGIN
      LOCK TABLE machine IN ACCESS EXCLUSIVE MODE NOWAIT;
      IF current_setting('server_version_num')::integer >= 170000 THEN
        PERFORM set_config('transaction_timeout', '10s', true);
      END IF;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      IF attempt < 120 THEN PERFORM pg_sleep(0.5); END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'Could not lock the machine table in 120 tries';
END $$;
--> statement-breakpoint
-- A person's device is no hand for this function any more: the one below writes to it, and takes the device before its machine, as every other write does. In the other order the two would wait for each other. Only the condition of the provider is new.
CREATE OR REPLACE FUNCTION ren_refuse_brain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  retired timestamp := CASE WHEN TG_OP = 'DELETE' THEN ren_retirement_after(OLD.retired_at) ELSE NEW.retired_at END;
  refused text := 'brn_' || substr(OLD.id, 5);
  hand_id text;
BEGIN
  -- Two brains can share hands, so each takes them in the same order. A chat can have one hand twice, as the current one and the one it leaves.
  FOR hand_id IN SELECT DISTINCT h.machine_id FROM agent_session s JOIN session_hand h ON h.session_id = s.id
    WHERE s.brain_id = refused AND h.machine_id <> OLD.id ORDER BY h.machine_id
  LOOP
    UPDATE machine m SET refusals =
      coalesce((SELECT jsonb_agg(entry) FROM jsonb_array_elements(m.refusals) entry WHERE entry ->> 'brain' <> refused), '[]')
      || jsonb_build_array(jsonb_build_object('brain', refused, 'before', ceil(extract(epoch FROM retired)), 'confirmedAt', NULL))
    WHERE m.id = hand_id AND m.kind = 'hand' AND m.provider IS DISTINCT FROM 'device';
  END LOOP;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Every device that the space of a retired brain can use must refuse that brain, also a device that none of its chats uses now. An entry stays for 16 minutes: then every token that it refuses has expired.
CREATE FUNCTION ren_refuse_brain_on_devices() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  refused text := 'brn_' || substr(OLD.id, 5);
  retired bigint := ceil(extract(epoch FROM CASE WHEN TG_OP = 'DELETE' THEN ren_retirement_after(OLD.retired_at) ELSE NEW.retired_at END));
  shared record;
BEGIN
  FOR shared IN SELECT d.id, d.machine_id FROM device_space s JOIN device d ON d.id = s.device_id
    WHERE s.space_id = OLD.space_id ORDER BY d.id
  LOOP
    UPDATE device SET relay_behind_since = date_trunc('milliseconds', clock_timestamp())
      WHERE id = shared.id AND executor_version IS NOT NULL;
    UPDATE machine m SET refusals =
      coalesce((SELECT jsonb_agg(entry) FROM jsonb_array_elements(m.refusals) entry
        WHERE entry ->> 'brain' <> refused AND (entry ->> 'before')::bigint > retired - 960), '[]')
      || jsonb_build_array(jsonb_build_object('brain', refused, 'before', retired, 'confirmedAt', NULL))
    WHERE m.id = shared.machine_id;
  END LOOP;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER ren_refuse_brain_on_devices AFTER UPDATE OF generation ON machine
  FOR EACH ROW WHEN (NEW.kind = 'brain' AND NEW.generation <> OLD.generation) EXECUTE FUNCTION ren_refuse_brain_on_devices();
--> statement-breakpoint
CREATE TRIGGER ren_refuse_deleted_brain_on_devices AFTER DELETE ON machine
  FOR EACH ROW WHEN (OLD.kind = 'brain') EXECUTE FUNCTION ren_refuse_brain_on_devices();
