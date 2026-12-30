-- Written by hand, also the function at the end: regenerating this migration drops both, so add them again.
-- A running server holds chats and their hands. Take every table that this migration needs at once, and never wait with one
-- of them locked. Release the whole attempt before sleeping, so no request queues. In a deploy together with the migrations
-- session_note and device, the transaction has all these tables already.
-- A later migration of the same deploy adds a column to machine, so take it here in the strongest mode: a lock that grows can wait behind a save.
DO $$
BEGIN
  FOR attempt IN 1..120 LOOP
    BEGIN
      LOCK TABLE session_hand, machine IN ACCESS EXCLUSIVE MODE NOWAIT;
      LOCK TABLE agent_session IN SHARE ROW EXCLUSIVE MODE NOWAIT;
      IF current_setting('server_version_num')::integer >= 170000 THEN
        PERFORM set_config('transaction_timeout', '10s', true);
      END IF;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      IF attempt < 120 THEN PERFORM pg_sleep(0.5); END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'The tables of the session_move migration stayed locked by other transactions in 120 tries';
END $$;
--> statement-breakpoint
CREATE TABLE "session_move" (
	"id" text PRIMARY KEY,
	"session_id" text NOT NULL,
	"from_hand_id" text NOT NULL,
	"to_hand" jsonb NOT NULL,
	"to_machine_id" text,
	"to_folder" text,
	"step" text DEFAULT 'check' NOT NULL,
	"step_since" timestamp DEFAULT now() NOT NULL,
	"files" text NOT NULL,
	"found_files" integer DEFAULT 0 NOT NULL,
	"pack_key" text,
	"repositories" jsonb,
	"left_behind" jsonb DEFAULT '[]' NOT NULL,
	"renamed_folder" text,
	"is_waiting_for_device" boolean DEFAULT false NOT NULL,
	"was_running" boolean DEFAULT false NOT NULL,
	"asker" jsonb NOT NULL,
	"held_since" timestamp,
	"restarts" integer DEFAULT 0 NOT NULL,
	"run_epoch" integer DEFAULT 0 NOT NULL,
	"failure" text,
	"failed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "session_hand" ADD COLUMN "is_work_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "session_move_session_id_uidx" ON "session_move" ("session_id");--> statement-breakpoint
CREATE INDEX "session_move_to_machine_id_idx" ON "session_move" ("to_machine_id");--> statement-breakpoint
ALTER TABLE "session_move" ADD CONSTRAINT "session_move_session_id_agent_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "agent_session"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "session_move" ADD CONSTRAINT "session_move_from_hand_id_session_hand_id_fkey" FOREIGN KEY ("from_hand_id") REFERENCES "session_hand"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "session_move" ADD CONSTRAINT "session_move_to_machine_id_machine_id_fkey" FOREIGN KEY ("to_machine_id") REFERENCES "machine"("id") ON DELETE SET NULL;--> statement-breakpoint
-- The hand that a chat goes to must refuse a retired brain too. Until the switch only session_move names it.
-- The rest is the function of device_refusals: a person's device is not for this one, because ren_refuse_brain_on_devices writes to it in its own order.
CREATE OR REPLACE FUNCTION ren_refuse_brain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  retired timestamp := CASE WHEN TG_OP = 'DELETE' THEN ren_retirement_after(OLD.retired_at) ELSE NEW.retired_at END;
  refused text := 'brn_' || substr(OLD.id, 5);
  hand_id text;
BEGIN
  -- Two brains can share hands, so each takes them in the same order. A chat can have one hand twice, as the current one and the one it leaves.
  FOR hand_id IN SELECT h.machine_id FROM agent_session s JOIN session_hand h ON h.session_id = s.id
      WHERE s.brain_id = refused AND h.machine_id <> OLD.id
    UNION SELECT m.to_machine_id FROM agent_session s JOIN session_move m ON m.session_id = s.id
      WHERE s.brain_id = refused AND m.to_machine_id <> OLD.id
    ORDER BY 1
  LOOP
    UPDATE machine m SET refusals =
      coalesce((SELECT jsonb_agg(entry) FROM jsonb_array_elements(m.refusals) entry WHERE entry ->> 'brain' <> refused), '[]')
      || jsonb_build_array(jsonb_build_object('brain', refused, 'before', ceil(extract(epoch FROM retired)), 'confirmedAt', NULL))
    WHERE m.id = hand_id AND m.kind = 'hand' AND m.provider IS DISTINCT FROM 'device';
  END LOOP;
  RETURN NULL;
END $$;
