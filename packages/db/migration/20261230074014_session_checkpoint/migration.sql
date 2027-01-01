-- The new tables reference tables that saves write. Take both locks at once and never wait while holding one, and give up
-- after a minute instead of holding back every chat behind this migration.
DO $$
BEGIN
  FOR attempt IN 1..120 LOOP
    BEGIN
      LOCK TABLE agent_session, session_hand IN SHARE ROW EXCLUSIVE MODE NOWAIT;
      IF current_setting('server_version_num')::integer >= 170000 THEN
        PERFORM set_config('transaction_timeout', '10s', true);
      END IF;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      IF attempt < 120 THEN PERFORM pg_sleep(0.5); END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'The tables of the session_checkpoint migration stayed locked by other transactions in 120 tries';
END $$;
--> statement-breakpoint
CREATE TABLE "session_agent_move" (
	"session_id" text PRIMARY KEY,
	"message_id" text NOT NULL,
	"to_hand" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session_checkpoint" (
	"session_id" text PRIMARY KEY,
	"hand_id" text NOT NULL,
	"storage_key" text,
	"size_bytes" bigint,
	"fingerprint" text,
	"repositories" jsonb,
	"taken_at" timestamp,
	"pending_key" text,
	"pending_since" timestamp,
	"failure" text,
	"failed_at" timestamp,
	"failures" integer DEFAULT 0 NOT NULL,
	"pinned_key" text,
	"pinned_until" timestamp
);
--> statement-breakpoint
CREATE INDEX "session_checkpoint_hand_id_idx" ON "session_checkpoint" ("hand_id");--> statement-breakpoint
ALTER TABLE "session_agent_move" ADD CONSTRAINT "session_agent_move_session_id_agent_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "agent_session"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "session_checkpoint" ADD CONSTRAINT "session_checkpoint_hand_id_session_hand_id_fkey" FOREIGN KEY ("hand_id") REFERENCES "session_hand"("id") ON DELETE CASCADE;