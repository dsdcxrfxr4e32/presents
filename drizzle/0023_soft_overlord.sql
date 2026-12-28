ALTER TABLE "projects" ALTER COLUMN "status" SET DEFAULT 'active';--> statement-breakpoint
ALTER TABLE "project_links" ADD COLUMN "quote_unavailable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_links" ADD COLUMN "quote_unavailable_note" text;--> statement-breakpoint
ALTER TABLE "project_links" ADD COLUMN "supplier_price_was" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "project_links" ADD COLUMN "quantity_when_ordered" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "rfqs" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
UPDATE "projects" SET "status" = 'active' WHERE "status" = 'upcoming';
