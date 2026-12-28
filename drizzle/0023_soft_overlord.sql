ALTER TABLE "projects" ALTER COLUMN "status" SET DEFAULT 'active';--> statement-breakpoint
ALTER TABLE "project_links" ADD COLUMN "quote_unavailable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_links" ADD COLUMN "quote_unavailable_note" text;--> statement-breakpoint
ALTER TABLE "project_links" ADD COLUMN "supplier_price_was" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "project_links" ADD COLUMN "quantity_when_ordered" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "rfqs" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
UPDATE "projects" SET "status" = 'active' WHERE "status" = 'upcoming';
--> statement-breakpoint
UPDATE "user_module_permissions" p SET "can_view" = true, "can_create" = true, "can_edit" = true, "can_delete" = true, "can_approve" = true, "can_send_external" = true, "can_export" = true
WHERE p."user_id" IN (
  SELECT u."id" FROM "users" u JOIN "user_module_permissions" x ON x."user_id" = u."id"
  WHERE u."role" <> 'admin' AND (x."can_create" OR x."can_edit" OR x."can_delete" OR x."can_approve" OR x."can_send_external")
);
