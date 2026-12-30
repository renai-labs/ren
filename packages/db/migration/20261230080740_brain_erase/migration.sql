CREATE TABLE "brain_erase" (
	"brain_id" text PRIMARY KEY,
	"organization_id" text NOT NULL,
	"provider" text,
	"next_generation" integer NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_try_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "brain_erase_next_try_at_idx" ON "brain_erase" ("next_try_at");