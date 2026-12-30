-- The trigger needs a lock on machine that waits for every write. Take it at once or try again: a request that waited behind it would hold its own locks meanwhile.
DO $$
BEGIN
  FOR attempt IN 1..120 LOOP
    BEGIN
      LOCK TABLE machine IN SHARE ROW EXCLUSIVE MODE NOWAIT;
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
-- Deleting an organization, a space or an unused brain deletes its machine row, also by hand and also under an older server. What is needed to erase the brain at its platform must stay.
CREATE FUNCTION ren_record_brain_erase() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO brain_erase (brain_id, organization_id, provider, next_generation, next_try_at, created_at)
  VALUES ('brn_' || substr(OLD.id, 5), OLD.organization_id, OLD.provider, OLD.generation + 1,
    clock_timestamp() AT TIME ZONE 'UTC', clock_timestamp() AT TIME ZONE 'UTC')
  ON CONFLICT (brain_id) DO UPDATE SET
    next_generation = greatest(brain_erase.next_generation, excluded.next_generation), next_try_at = excluded.next_try_at;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- A brain that Ren made a machine for has a binding, or kept the image or the code of its last one. Such a brain has nothing at a platform that starts brains by itself.
CREATE TRIGGER ren_record_brain_erase AFTER DELETE ON machine FOR EACH ROW
  WHEN (OLD.kind = 'brain' AND OLD.binding IS NULL AND (
    OLD.provider = 'cloudflare' OR (OLD.provider IS NULL AND OLD.image IS NULL AND OLD.bundles IS NULL)))
  EXECUTE FUNCTION ren_record_brain_erase();
