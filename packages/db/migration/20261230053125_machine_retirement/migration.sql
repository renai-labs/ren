-- A new generation retires the old one, whichever version of the server raises it. The time is read after the lock of the row, so each token of the old generation was signed before it.
-- The logins of the egress are not written here: the clean-up of an older server revokes every login of the machine that is not revoked yet. CredentialCallers compares a login with the generation of its machine instead.
CREATE FUNCTION ren_retire_machine() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.generation < OLD.generation THEN RAISE EXCEPTION 'The generation of a machine cannot go down'; END IF;
  NEW.retired_at := clock_timestamp() AT TIME ZONE 'UTC';
  NEW.stopping := NULL;
  NEW.stopping_since := NULL;
  NEW.keeps_work := false;
  NEW.refusals := '[]';
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER ren_retire_machine BEFORE UPDATE OF generation ON machine
  FOR EACH ROW WHEN (NEW.generation <> OLD.generation) EXECUTE FUNCTION ren_retire_machine();
--> statement-breakpoint
-- Every hand of a retired brain must refuse it. AFTER, because one statement can delete a brain's machine and its hands.
CREATE FUNCTION ren_refuse_brain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  retired timestamp := CASE WHEN TG_OP = 'DELETE' THEN clock_timestamp() AT TIME ZONE 'UTC' ELSE NEW.retired_at END;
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
    WHERE m.id = hand_id AND m.kind = 'hand';
  END LOOP;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER ren_refuse_brain AFTER UPDATE OF generation ON machine
  FOR EACH ROW WHEN (NEW.kind = 'brain' AND NEW.generation <> OLD.generation) EXECUTE FUNCTION ren_refuse_brain();
--> statement-breakpoint
CREATE TRIGGER ren_refuse_deleted_brain AFTER DELETE ON machine
  FOR EACH ROW WHEN (OLD.kind = 'brain') EXECUTE FUNCTION ren_refuse_brain();
