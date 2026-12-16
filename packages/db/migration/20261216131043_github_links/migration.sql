ALTER TABLE "channel_install_state" ADD COLUMN "workspace" text;
--> statement-breakpoint
DO $$
DECLARE
  owners integer;
BEGIN
  SELECT count(*) INTO owners FROM (
    SELECT "user_id" FROM "account" WHERE "provider_id" = 'github' GROUP BY "user_id" HAVING count(*) > 1
  ) AS found;
  IF owners > 0 THEN
    RAISE EXCEPTION '% Ren users have more than one GitHub account. Each owner must unlink all but one before this migration runs.', owners;
  END IF;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX "account_github_userId_uidx" ON "account" ("user_id") WHERE "provider_id" = 'github';
