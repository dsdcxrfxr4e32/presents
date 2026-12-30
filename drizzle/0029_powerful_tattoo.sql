ALTER TABLE "studio_invites" ADD COLUMN "email" "citext";--> statement-breakpoint
ALTER TABLE "studio_invites" ADD COLUMN "emailed_at" timestamp with time zone;