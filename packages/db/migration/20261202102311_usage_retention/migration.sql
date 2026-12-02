CREATE OR REPLACE FUNCTION usage_event_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.time < (now() AT TIME ZONE 'UTC') - interval '180 days' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'usage_event is append only: % refused', TG_OP;
END;
$$;
