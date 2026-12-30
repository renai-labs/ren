-- The following column additions and triggers run in this transaction. Take both locks or neither:
-- a login writer must never queue a save behind a partly locked migration.
DO $$
BEGIN
  FOR attempt IN 1..120 LOOP
    BEGIN
      LOCK TABLE credential_caller IN SHARE ROW EXCLUSIVE MODE NOWAIT;
      LOCK TABLE machine IN ACCESS EXCLUSIVE MODE NOWAIT;
      IF current_setting('server_version_num')::integer >= 170000 THEN
        PERFORM set_config('transaction_timeout', '10s', true);
      END IF;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      IF attempt < 120 THEN PERFORM pg_sleep(0.5); END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'Could not lock the machine and login tables in 120 tries';
END $$;
