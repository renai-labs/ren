-- Both server versions change generations. Take the time after locking the row, in the transaction
-- that retires it. The old external ID can disappear in this same update.
CREATE FUNCTION ren_retire_machine() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  retired timestamp := clock_timestamp() AT TIME ZONE 'UTC';
  owner_id text := CASE WHEN OLD.kind = 'brain' THEN 'brn_' || substr(OLD.id, 5) ELSE coalesce(OLD.old_id, OLD.id) END;
  hand_id text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.generation = OLD.generation THEN RETURN NEW; END IF;
    IF NEW.generation < OLD.generation THEN RAISE EXCEPTION 'Machine generation went backwards'; END IF;
    NEW.retired_at := retired;
    NEW.stopping := NULL;
    NEW.stopping_since := NULL;
    NEW.keeps_work := false;
    NEW.refusals := '[]';
  END IF;
  UPDATE credential_caller SET revoked_at = retired, address = NULL
    WHERE workload_kind = OLD.kind AND workload_id = owner_id AND generation = OLD.generation AND revoked_at IS NULL;
  IF OLD.kind = 'brain' THEN
    -- Current and leaving assignments can point at the same machine. Take shared hands in a stable order.
    FOR hand_id IN SELECT DISTINCT h.machine_id FROM agent_session s JOIN session_hand h ON h.session_id = s.id
      WHERE s.brain_id = owner_id AND h.machine_id IS NOT NULL AND h.machine_id <> OLD.id ORDER BY h.machine_id
    LOOP
      UPDATE machine SET refusals =
        coalesce((SELECT jsonb_agg(entry) FROM jsonb_array_elements(refusals) entry WHERE entry ->> 'brain' <> owner_id), '[]')
        || jsonb_build_array(jsonb_build_object('brain', owner_id, 'before', ceil(extract(epoch FROM retired)), 'confirmedAt', NULL))
      WHERE id = hand_id AND kind = 'hand';
    END LOOP;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER ren_retire_machine BEFORE UPDATE OF generation OR DELETE ON machine
  FOR EACH ROW EXECUTE FUNCTION ren_retire_machine();
--> statement-breakpoint
-- An in-flight create can still try to upsert its login after retirement. Serialize it with the
-- generation change, including when the writer is an older server. Never reopen a retired login.
CREATE FUNCTION ren_check_machine_login() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  current_generation integer;
BEGIN
  SELECT generation INTO current_generation FROM machine
    WHERE id = 'mch_' || substr(NEW.workload_id, 5) AND kind = NEW.workload_kind
      AND organization_id = NEW.organization_id
      AND (CASE WHEN kind = 'brain' THEN 'brn_' || substr(id, 5) ELSE coalesce(old_id, id) END) = NEW.workload_id
    FOR SHARE;
  IF current_generation IS DISTINCT FROM NEW.generation THEN RETURN NULL; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER ren_check_machine_login BEFORE INSERT ON credential_caller
  FOR EACH ROW EXECUTE FUNCTION ren_check_machine_login();
