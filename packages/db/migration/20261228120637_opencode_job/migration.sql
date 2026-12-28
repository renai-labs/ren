CREATE TABLE "opencode_job" (
	"notification_id" text,
	"id" text NOT NULL,
	"session_id" text,
	"child_session_id" text,
	"kind" text NOT NULL,
	"title" text,
	"status" text NOT NULL,
	"output" text,
	"error" text,
	"time_created" bigint NOT NULL,
	CONSTRAINT "opencode_job_pkey" PRIMARY KEY("session_id","notification_id")
);
--> statement-breakpoint
ALTER TABLE "opencode_job" ADD CONSTRAINT "opencode_job_session_id_agent_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "agent_session"("id") ON DELETE CASCADE;