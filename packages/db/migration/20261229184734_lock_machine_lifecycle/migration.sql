-- The next two migrations change machine in this transaction. Take its lock or nothing: a server's save locks a brain, its machine and then a chat, and must never wait behind a migration that waits itself.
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
