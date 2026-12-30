-- Written by hand: a new chat locks agent_session and then its brain. Take every table that this migration needs at once,
-- and never wait with one of them locked. Release the whole attempt before sleeping, so no read of a brain queues.
-- One deploy runs all new migrations in this transaction. The later ones change agent_session and machine, so take both here
-- in the strongest mode: a migration that asks for more while it holds these locks can wait behind a save that needs them.
DO $$
BEGIN
  FOR attempt IN 1..120 LOOP
    BEGIN
      LOCK TABLE brain, agent_session, machine IN ACCESS EXCLUSIVE MODE NOWAIT;
      LOCK TABLE "user" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
      IF current_setting('server_version_num')::integer >= 170000 THEN
        PERFORM set_config('transaction_timeout', '10s', true);
      END IF;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      IF attempt < 120 THEN PERFORM pg_sleep(0.5); END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'The tables of the session_note migration stayed locked by other transactions in 120 tries';
END $$;
--> statement-breakpoint
CREATE TABLE "session_note" (
	"id" text PRIMARY KEY,
	"session_id" text NOT NULL,
	"sender_id" text,
	"note" jsonb NOT NULL,
	"continues" boolean NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brain" ADD COLUMN "features" jsonb DEFAULT '[]' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "session_note_session_id_continues_uidx" ON "session_note" ("session_id") WHERE "continues";--> statement-breakpoint
CREATE INDEX "session_note_session_id_created_at_idx" ON "session_note" ("session_id","created_at");--> statement-breakpoint
ALTER TABLE "session_note" ADD CONSTRAINT "session_note_session_id_agent_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "agent_session"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "session_note" ADD CONSTRAINT "session_note_sender_id_user_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "user"("id") ON DELETE SET NULL;