ALTER TABLE "inbound_emails" ADD COLUMN "rfq_id" uuid;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD COLUMN "read_error" text;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD COLUMN "handled_by" uuid;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD COLUMN "handled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "ai_needs_check_fields" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_rfq_id_rfqs_id_fk" FOREIGN KEY ("rfq_id") REFERENCES "public"."rfqs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Supplier replies by email (spec 2.5.5, OD-09) are written by the owner connection before a firm is known.
-- Studios read them through the same tenant policy as every other table; rows without a firm stay invisible.
ALTER TABLE inbound_emails ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON inbound_emails USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);
