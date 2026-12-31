CREATE FUNCTION ren_retirement_after(last timestamp) RETURNS timestamp LANGUAGE sql VOLATILE AS $$
  SELECT greatest(clock_timestamp() AT TIME ZONE 'UTC', date_trunc('second', last - interval '1 microsecond') + interval '2 seconds')
$$;
--> statement-breakpoint
CREATE FUNCTION ren_retire_machine() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.generation < OLD.generation THEN RAISE EXCEPTION 'The generation of a machine cannot go down'; END IF;
  NEW.retired_at := ren_retirement_after(OLD.retired_at);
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
CREATE FUNCTION ren_refuse_brain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  retired timestamp := CASE WHEN TG_OP = 'DELETE' THEN ren_retirement_after(OLD.retired_at) ELSE NEW.retired_at END;
  refused text := 'brn_' || substr(OLD.id, 5);
  hand_id text;
BEGIN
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
