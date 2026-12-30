ALTER TABLE "machine" ADD COLUMN "previous" jsonb;--> statement-breakpoint
ALTER TABLE "machine" ADD COLUMN "kept" jsonb DEFAULT '[]' NOT NULL;