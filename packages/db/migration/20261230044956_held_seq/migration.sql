ALTER TABLE "agent_session" ADD COLUMN "saved_at" timestamp;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "held_seq" bigint;