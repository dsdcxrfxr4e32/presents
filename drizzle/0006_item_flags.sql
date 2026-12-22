CREATE TABLE "item_flags" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"project_link_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"via" text NOT NULL,
	"presentation_id" uuid,
	"actor_user_id" uuid,
	"actor_label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_flags_kind" CHECK ("item_flags"."kind" in ('client_yes', 'client_no')),
	CONSTRAINT "item_flags_via" CHECK ("item_flags"."via" in ('link', 'studio'))
);
--> statement-breakpoint
ALTER TABLE "item_flags" ADD CONSTRAINT "item_flags_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_flags" ADD CONSTRAINT "item_flags_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_flags" ADD CONSTRAINT "item_flags_project_link_id_project_links_id_fk" FOREIGN KEY ("project_link_id") REFERENCES "public"."project_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_flags" ADD CONSTRAINT "item_flags_presentation_id_presentations_id_fk" FOREIGN KEY ("presentation_id") REFERENCES "public"."presentations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_flags" ADD CONSTRAINT "item_flags_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "item_flags_link_idx" ON "item_flags" USING btree ("firm_id","project_link_id","created_at" DESC NULLS LAST);--> statement-breakpoint
-- Each studio sees only its own flags, like every other tenant table.
ALTER TABLE item_flags ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON item_flags USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);
