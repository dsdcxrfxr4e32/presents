CREATE TABLE "ai_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"user_id" uuid,
	"feature" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_requests_firm_user_idx" ON "ai_requests" USING btree ("firm_id","user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
-- Each studio sees only its own AI readings, like every other tenant table.
ALTER TABLE ai_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON ai_requests USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
-- Spec 7.5 and OD-11: the platform's own summary for manual invoicing, one row per studio, counts only.
-- A view reads its tables with its owner's rights, so it sees every studio: the app's role presents_app
-- (granted every new table and view by default in 0001_rls.sql) is refused it here.
CREATE VIEW platform_firm_usage AS
SELECT
  f.id AS firm_id,
  f.slug,
  f.name,
  f.billing_plan_model,
  f.billing_seat_limit,
  f.created_at,
  (SELECT count(*) FROM users u WHERE u.firm_id = f.id AND u.status = 'active')::int AS active_user_count,
  (SELECT count(*) FROM users u WHERE u.firm_id = f.id AND u.status = 'invited')::int AS invited_user_count,
  (SELECT count(*) FROM projects p WHERE p.firm_id = f.id AND p.status = 'active')::int AS active_project_count,
  (SELECT count(*) FROM projects p WHERE p.firm_id = f.id AND p.status = 'upcoming')::int AS upcoming_project_count,
  (SELECT count(*) FROM ai_requests a WHERE a.firm_id = f.id AND a.created_at >= date_trunc('month', now()))::int AS ai_requests_this_month,
  (SELECT max(u.last_login_at) FROM users u WHERE u.firm_id = f.id) AS last_sign_in_at
FROM firms f;--> statement-breakpoint
REVOKE ALL ON platform_firm_usage FROM presents_app;
--> statement-breakpoint
-- The founder's Platform page (his decision, 21 Dec 2026) reads this view, and nothing else, as presents_platform.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'presents_platform') THEN
    CREATE ROLE presents_platform NOLOGIN NOBYPASSRLS;
  END IF;
END $$;--> statement-breakpoint
GRANT presents_platform TO CURRENT_USER;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO presents_platform;--> statement-breakpoint
GRANT SELECT ON platform_firm_usage TO presents_platform;
