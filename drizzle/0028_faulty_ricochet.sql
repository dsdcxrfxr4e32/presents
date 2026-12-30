CREATE TABLE "studio_invites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"label" text NOT NULL,
	"firm_id" uuid,
	"used_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "studio_invites" ADD CONSTRAINT "studio_invites_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "studio_invites_token_uq" ON "studio_invites" USING btree ("token");--> statement-breakpoint
-- Invitations are the founder's and exist before any studio: the app's tenant role never touches them.
REVOKE ALL ON "studio_invites" FROM presents_app;
