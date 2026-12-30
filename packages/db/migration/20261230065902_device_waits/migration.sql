-- Written by hand: ask for the table again and again, because a waiting ALTER would hold up every read of it behind a long save.
DO $$
BEGIN
  FOR attempt IN 1..120 LOOP
    BEGIN
      LOCK TABLE session_hand IN ACCESS EXCLUSIVE MODE NOWAIT;
      IF current_setting('server_version_num')::integer >= 170000 THEN
        PERFORM set_config('transaction_timeout', '10s', true);
      END IF;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      IF attempt < 120 THEN PERFORM pg_sleep(0.5); END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'The table of the device_waits migration stayed locked by other transactions in 120 tries';
END $$;
--> statement-breakpoint
ALTER TABLE "session_hand" ADD COLUMN "waiting_since" timestamp;--> statement-breakpoint
ALTER TABLE "session_hand" ADD COLUMN "continued_at" timestamp[] DEFAULT '{}'::timestamp[] NOT NULL;