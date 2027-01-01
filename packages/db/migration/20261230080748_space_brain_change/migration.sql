-- Written by hand, as the block below: regenerating this migration drops it, so add it again.
-- Takes the lock at once or not at all, so no request waits behind this migration while it waits for another one.
DO $$
BEGIN
  FOR attempt IN 1..120 LOOP
    BEGIN
      LOCK TABLE space IN ACCESS EXCLUSIVE MODE NOWAIT;
      IF current_setting('server_version_num')::integer >= 170000 THEN
        PERFORM set_config('transaction_timeout', '10s', true);
      END IF;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      IF attempt < 120 THEN PERFORM pg_sleep(0.5); END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'The table space stayed locked by other transactions in 120 tries';
END $$;
--> statement-breakpoint
ALTER TABLE "space" ADD COLUMN "brain_change_state" text;--> statement-breakpoint
ALTER TABLE "space" ADD COLUMN "brain_change_epoch" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "space" ADD COLUMN "brain_change_step" text;--> statement-breakpoint
ALTER TABLE "space" ADD COLUMN "brain_change_input" jsonb;--> statement-breakpoint
ALTER TABLE "space" ADD COLUMN "brain_change_started_at" timestamp;--> statement-breakpoint
ALTER TABLE "space" ADD COLUMN "brain_change_report" jsonb;