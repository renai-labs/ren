CREATE TABLE "device_pairing" (
	"id" text PRIMARY KEY,
	"code" text NOT NULL,
	"secret_hash" text NOT NULL,
	"name" text NOT NULL,
	"os" text NOT NULL,
	"arch" text NOT NULL,
	"address" text,
	"status" text DEFAULT 'waiting' NOT NULL,
	"device_id" text,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "device_pairing_code_waiting_uidx" ON "device_pairing" ("code") WHERE "status" = 'waiting';--> statement-breakpoint
CREATE INDEX "device_pairing_expires_at_idx" ON "device_pairing" ("expires_at");--> statement-breakpoint
ALTER TABLE "device_pairing" ADD CONSTRAINT "device_pairing_device_id_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "device"("id") ON DELETE CASCADE;