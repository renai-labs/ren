-- A brain that wakes reads its space and then writes the hands of its chats. Take every lock at once and never wait while
-- holding one, else the migration and that write wait for each other, and the brain loses its write.
DO $$
BEGIN
  FOR attempt IN 1..120 LOOP
    BEGIN
      LOCK TABLE space, session_hand IN ACCESS EXCLUSIVE MODE NOWAIT;
      LOCK TABLE device IN SHARE ROW EXCLUSIVE MODE NOWAIT;
      IF current_setting('server_version_num')::integer >= 170000 THEN
        PERFORM set_config('transaction_timeout', '10s', true);
      END IF;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      IF attempt < 120 THEN PERFORM pg_sleep(0.5); END IF;
    END;
  END LOOP;
  RAISE EXCEPTION 'The tables of the chat_hand migration stayed locked by other transactions in 120 tries';
END $$;
--> statement-breakpoint
ALTER TABLE "session_hand" ADD COLUMN "placement" text DEFAULT 'remote' NOT NULL;--> statement-breakpoint
ALTER TABLE "session_hand" ADD COLUMN "device_id" text;--> statement-breakpoint
ALTER TABLE "session_hand" ADD COLUMN "replaced_name" text;--> statement-breakpoint
ALTER TABLE "space" ADD COLUMN "hand_device_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "session_hand_device_id_folder_uidx" ON "session_hand" ("device_id",lower("folder"));--> statement-breakpoint
ALTER TABLE "session_hand" ADD CONSTRAINT "session_hand_device_id_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "device"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "session_hand" ADD CONSTRAINT "session_hand_placement_check" CHECK (case "placement" when 'remote' then "template_id" is not null when 'device' then true when 'colocated' then true when 'standard' then true when 'none' then true else false end);--> statement-breakpoint
ALTER TABLE "space" DROP CONSTRAINT "space_hand_check", ADD CONSTRAINT "space_hand_check" CHECK (case "hand_placement" when 'remote' then "hand_template_id" is not null when 'colocated' then "hand_template_id" is null when 'none' then "hand_template_id" is null when 'device' then "hand_template_id" is null when 'standard' then "hand_template_id" is null else false end);--> statement-breakpoint
-- A server from before this migration gives each chat of a brain one version of a template, also a chat that has no
-- template. Such a chat then moves to that template, so it keeps its tools when an older server runs again.
CREATE FUNCTION ren_old_hand_target() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.placement := 'remote';
  NEW.template_id := NEW.target ->> 'machineTemplateId';
  NEW.device_id := NULL;
  NEW.machine_id := NULL;
  NEW.folder := NULL;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER ren_old_hand_target BEFORE UPDATE OF target ON session_hand FOR EACH ROW
  WHEN (NEW.placement <> 'remote' AND NEW.target IS NOT NULL) EXECUTE FUNCTION ren_old_hand_target();
