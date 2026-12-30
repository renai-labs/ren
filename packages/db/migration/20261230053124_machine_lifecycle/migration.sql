ALTER TABLE "machine" ADD COLUMN "attempt" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "machine" ADD COLUMN "stopping" text;--> statement-breakpoint
ALTER TABLE "machine" ADD COLUMN "stopping_since" timestamp;--> statement-breakpoint
ALTER TABLE "machine" ADD COLUMN "keeps_work" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "machine" ADD COLUMN "retired_at" timestamp;--> statement-breakpoint
ALTER TABLE "machine" ADD COLUMN "refusals" jsonb DEFAULT '[]' NOT NULL;