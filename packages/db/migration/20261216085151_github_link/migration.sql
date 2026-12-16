CREATE TABLE "github_handle" (
	"user_id" text PRIMARY KEY,
	"account_id" text NOT NULL,
	"login" text NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "github_link_state" (
	"state" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"code_verifier" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp NOT NULL,
	"consumed_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "github_handle" ADD CONSTRAINT "github_handle_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "github_link_state" ADD CONSTRAINT "github_link_state_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "github_link_state" ADD CONSTRAINT "github_link_state_session_id_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "github_link_state" ADD CONSTRAINT "github_link_state_organization_id_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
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
