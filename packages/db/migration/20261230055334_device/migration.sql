-- The new tables reference tables that saves write, and one of them gets a column. A save writes a space and then reads a machine.
-- Take every lock at once and never wait while holding one, else the migration and a save wait for each other.
-- A deploy runs all new migrations in one transaction, so this takes the locks of chat_hand too. A brain that wakes
-- reads its space and then writes the hands of its chats: a lock on session_hand that came later would never end.
DO $$
BEGIN
  FOR attempt IN 1..120 LOOP
    BEGIN
      LOCK TABLE organization, "user" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
      LOCK TABLE space, session_hand, machine IN ACCESS EXCLUSIVE MODE NOWAIT;
      IF current_setting('server_version_num')::integer >= 170000 THEN
        PERFORM set_config('transaction_timeout', '10s', true);
      END IF;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      IF attempt < 120 THEN PERFORM pg_sleep(0.5); END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'The tables of the device migration stayed locked by other transactions in 120 tries';
END $$;
--> statement-breakpoint
CREATE TABLE "device" (
	"id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"owner_user_id" text NOT NULL,
	"machine_id" text NOT NULL,
	"name" text NOT NULL,
	"os" text NOT NULL,
	"arch" text NOT NULL,
	"root" text,
	"abilities" jsonb DEFAULT '[]' NOT NULL,
	"executor_version" text,
	"browsers" jsonb DEFAULT '[]' NOT NULL,
	"token_hash" text,
	"connection_id" text,
	"online_since" timestamp,
	"relay_behind_since" timestamp,
	"keeps_checkpoints" boolean DEFAULT true NOT NULL,
	"lets_agents_move" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"removed_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "device_space" (
	"device_id" text,
	"space_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "device_space_pkey" PRIMARY KEY("device_id","space_id")
);
--> statement-breakpoint
ALTER TABLE "machine" ADD COLUMN "offline_since" timestamp;--> statement-breakpoint
CREATE UNIQUE INDEX "device_machine_id_uidx" ON "device" ("machine_id");--> statement-breakpoint
CREATE UNIQUE INDEX "device_token_hash_uidx" ON "device" ("token_hash");--> statement-breakpoint
CREATE INDEX "device_organization_id_idx" ON "device" ("organization_id");--> statement-breakpoint
CREATE INDEX "device_owner_user_id_idx" ON "device" ("owner_user_id");--> statement-breakpoint
CREATE INDEX "device_space_space_id_idx" ON "device_space" ("space_id");--> statement-breakpoint
ALTER TABLE "device" ADD CONSTRAINT "device_organization_id_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "device" ADD CONSTRAINT "device_owner_user_id_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "device" ADD CONSTRAINT "device_machine_id_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "machine"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "device_space" ADD CONSTRAINT "device_space_device_id_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "device"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "device_space" ADD CONSTRAINT "device_space_space_id_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "space"("id") ON DELETE CASCADE;
