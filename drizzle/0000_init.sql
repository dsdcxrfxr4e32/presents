CREATE EXTENSION IF NOT EXISTS citext;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE TYPE "public"."app_module" AS ENUM('capture', 'zones', 'quotes', 'rfq', 'presentations', 'boq', 'tracking', 'documents');--> statement-breakpoint
CREATE TYPE "public"."boq_status" AS ENUM('draft', 'final', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."card_activity_type" AS ENUM('viewed', 'created', 'updated', 'linked', 'duplicated', 'read', 'ai_extracted', 'rfq_sent', 'quote_received', 'presented', 'approved', 'rejected', 'substituted', 'boq_added', 'ordered', 'shipped', 'delivered', 'archived', 'restored', 'done');--> statement-breakpoint
CREATE TYPE "public"."card_status" AS ENUM('active', 'archived');--> statement-breakpoint
CREATE TYPE "public"."client_decision_type" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."finish_status_type" AS ENUM('green', 'yellow', 'red');--> statement-breakpoint
CREATE TYPE "public"."pricing_formula_type" AS ENUM('trade_plus_pct', 'trade_plus_fixed', 'public_minus_pct', 'custom');--> statement-breakpoint
CREATE TYPE "public"."project_link_status" AS ENUM('dump', 'active', 'approved', 'rejected', 'substituted');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('upcoming', 'active', 'completed');--> statement-breakpoint
CREATE TYPE "public"."project_team_role" AS ENUM('design_lead', 'procurement_controller', 'presenter');--> statement-breakpoint
CREATE TYPE "public"."quote_source_channel" AS ENUM('email_ai', 'supplier_portal', 'direct_upload', 'manual_entry');--> statement-breakpoint
CREATE TYPE "public"."quote_status" AS ENUM('draft_ai_review', 'confirmed', 'superseded', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."rfq_send_mode" AS ENUM('auto_email', 'manual_link');--> statement-breakpoint
CREATE TYPE "public"."rfq_status" AS ENUM('draft', 'sent', 'replied', 'closed');--> statement-breakpoint
CREATE TYPE "public"."tracking_status_type" AS ENUM('not_ordered', 'ordered', 'in_production', 'in_transit', 'delivered', 'issue');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('admin', 'user');--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('invited', 'active', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."who_orders_type" AS ENUM('firm', 'client');--> statement-breakpoint
CREATE TABLE "ai_alternative_candidates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tray_id" uuid NOT NULL,
	"firm_id" uuid NOT NULL,
	"source_tier" text NOT NULL,
	"matched_supplier_id" uuid,
	"candidate_payload" jsonb NOT NULL,
	"decision" text DEFAULT 'pending' NOT NULL,
	"accepted_card_id" uuid,
	"accepted_link_id" uuid
);
--> statement-breakpoint
CREATE TABLE "ai_alternative_trays" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"source_project_link_id" uuid NOT NULL,
	"source_card_id" uuid NOT NULL,
	"search_criteria_json" jsonb NOT NULL,
	"status" text DEFAULT 'searching' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_otps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"firm_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "boq_line_notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"boq_line_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "boq_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"boq_id" uuid NOT NULL,
	"project_link_id" uuid NOT NULL,
	"product_card_id" uuid NOT NULL,
	"product_title" text NOT NULL,
	"quantity" numeric(12, 2) NOT NULL,
	"unit_price" numeric(14, 2) NOT NULL,
	"line_total" numeric(16, 2) GENERATED ALWAYS AS (round(quantity * unit_price, 2)) STORED,
	"currency" char(3) DEFAULT 'EUR' NOT NULL,
	"supplier_id" uuid,
	"supplier_name" text,
	"quote_id" uuid,
	"quote_number" text,
	"finish_status" "finish_status_type",
	"finish_notes" text,
	"lead_time_text" text,
	"who_orders" "who_orders_type" DEFAULT 'firm' NOT NULL,
	"price_changed_flag" boolean DEFAULT false NOT NULL,
	"pending_quote_line_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "boqs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version_number" integer DEFAULT 1 NOT NULL,
	"status" "boq_status" DEFAULT 'draft' NOT NULL,
	"parent_boq_id" uuid,
	"promoted_by" uuid,
	"promoted_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "card_activity_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"product_card_id" uuid NOT NULL,
	"project_id" uuid,
	"event_type" "card_activity_type" NOT NULL,
	"actor_type" text NOT NULL,
	"actor_user_id" uuid,
	"actor_label" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "card_client_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"product_card_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"presentation_id" uuid,
	"presentation_item_id" uuid,
	"client_author_label" text DEFAULT 'Client' NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_tags" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"is_system_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"blob_url" text NOT NULL,
	"filename" text NOT NULL,
	"mime_type" text NOT NULL,
	"byte_size" bigint NOT NULL,
	"change_note" text,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"title" text NOT NULL,
	"tag_id" uuid NOT NULL,
	"current_version_number" integer DEFAULT 1 NOT NULL,
	"removed_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "firms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"logo_blob_url" text,
	"brand_primary_color" char(7) DEFAULT '#18181B' NOT NULL,
	"brand_secondary_color" char(7) DEFAULT '#F4F4F5' NOT NULL,
	"brand_accent_color" char(7) DEFAULT '#2563EB' NOT NULL,
	"contact_phone" text,
	"contact_email" text,
	"website_url" text,
	"office_address" text,
	"default_currency" char(3) DEFAULT 'EUR' NOT NULL,
	"billing_plan_model" text DEFAULT 'per_seat' NOT NULL,
	"billing_seat_limit" integer,
	"onboarding_completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "firms_slug_format" CHECK ("firms"."slug" ~ '^[a-z0-9-]+$')
);
--> statement-breakpoint
CREATE TABLE "inbound_emails" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid,
	"project_id" uuid,
	"supplier_id" uuid,
	"provider_message_id" text NOT NULL,
	"from_email" "citext" NOT NULL,
	"to_email" "citext" NOT NULL,
	"subject" text NOT NULL,
	"body_text" text,
	"attachment_blob_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"match_status" text DEFAULT 'unmatched_needs_triage' NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"module" "app_module" NOT NULL,
	"event_key" text NOT NULL,
	"notify_in_app" boolean DEFAULT true NOT NULL,
	"notify_email" boolean DEFAULT false NOT NULL,
	"updated_by" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"recipient_user_id" uuid NOT NULL,
	"project_id" uuid,
	"event_key" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"action_url" text NOT NULL,
	"read_at" timestamp with time zone,
	"email_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "permission_audit_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"target_user_id" uuid NOT NULL,
	"action" text NOT NULL,
	"before_state" jsonb,
	"after_state" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "presentation_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"presentation_id" uuid NOT NULL,
	"project_link_id" uuid NOT NULL,
	"product_card_id" uuid NOT NULL,
	"selection_group_name" text NOT NULL,
	"zone_names" text[] DEFAULT '{}'::text[] NOT NULL,
	"frozen_title" text NOT NULL,
	"frozen_brand" text,
	"frozen_description" text,
	"frozen_dimensions_text" text,
	"frozen_materials_text" text,
	"frozen_finish_spec_text" text,
	"frozen_image_blob_url" text,
	"frozen_gallery_blob_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"frozen_quantity" numeric(12, 2) NOT NULL,
	"frozen_client_price" numeric(14, 2),
	"frozen_currency" char(3) DEFAULT 'EUR' NOT NULL,
	"is_ai_alternative" boolean DEFAULT false NOT NULL,
	"paired_with_item_id" uuid,
	"client_decision" "client_decision_type" DEFAULT 'pending' NOT NULL,
	"decided_at" timestamp with time zone,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "presentations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"presentation_date" date DEFAULT now() NOT NULL,
	"description" text NOT NULL,
	"title" text NOT NULL,
	"share_token" text NOT NULL,
	"is_link_active" boolean DEFAULT true NOT NULL,
	"killed_by" uuid,
	"killed_at" timestamp with time zone,
	"frozen_firm_branding" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"submitted_at" timestamp with time zone,
	"is_locked_by_submission" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_cards" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"selection_group_id" uuid NOT NULL,
	"source_card_id" uuid,
	"is_ai_alternative" boolean DEFAULT false NOT NULL,
	"alternative_of_card_id" uuid,
	"title" text NOT NULL,
	"sku_code" text,
	"brand" text,
	"description" text,
	"dimensions_text" text,
	"materials_text" text,
	"finish_spec_text" text,
	"style_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"primary_image_blob_url" text,
	"gallery_image_blob_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_url" text,
	"supplier_id" uuid,
	"currency" char(3) DEFAULT 'EUR' NOT NULL,
	"public_price" numeric(14, 2),
	"trade_price" numeric(14, 2),
	"client_price" numeric(14, 2),
	"pricing_formula_type" "pricing_formula_type" DEFAULT 'trade_plus_pct' NOT NULL,
	"pricing_formula_value" numeric(14, 4),
	"is_custom_price" boolean DEFAULT false NOT NULL,
	"ai_extracted_at" timestamp with time zone,
	"ai_needs_check_fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"designer_comments" text DEFAULT '' NOT NULL,
	"status" "card_status" DEFAULT 'active' NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by" uuid,
	"search_vector" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple',
    coalesce(title,'') || ' ' || coalesce(sku_code,'') || ' ' || coalesce(brand,'') || ' ' ||
    coalesce(materials_text,'') || ' ' || coalesce(finish_spec_text,'') || ' ' || coalesce(designer_comments,''))) STORED,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_link_zones" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"project_link_id" uuid NOT NULL,
	"zone_id" uuid NOT NULL,
	"is_historical_archive_ref" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"product_card_id" uuid NOT NULL,
	"quantity" numeric(12, 2) DEFAULT '1' NOT NULL,
	"snapshot_title" text NOT NULL,
	"snapshot_sku_code" text,
	"snapshot_brand" text,
	"snapshot_description" text,
	"snapshot_dimensions_text" text,
	"snapshot_materials_text" text,
	"snapshot_finish_spec_text" text,
	"snapshot_image_blob_url" text,
	"snapshot_supplier_id" uuid,
	"currency" char(3) DEFAULT 'EUR' NOT NULL,
	"snapshot_public_price" numeric(14, 2),
	"snapshot_trade_price" numeric(14, 2),
	"snapshot_client_price" numeric(14, 2),
	"pricing_formula_type" "pricing_formula_type" DEFAULT 'trade_plus_pct' NOT NULL,
	"pricing_formula_value" numeric(14, 4),
	"is_custom_price" boolean DEFAULT false NOT NULL,
	"who_orders" "who_orders_type" DEFAULT 'firm' NOT NULL,
	"active_quote_line_id" uuid,
	"finish_status" "finish_status_type",
	"finish_notes" text,
	"lead_time_days" integer,
	"lead_time_text" text,
	"order_date" date,
	"ship_date" date,
	"delivery_date" date,
	"tracking_status" "tracking_status_type" DEFAULT 'not_ordered' NOT NULL,
	"link_status" "project_link_status" DEFAULT 'dump' NOT NULL,
	"substituted_by_link_id" uuid,
	"canvas_x" double precision,
	"canvas_y" double precision,
	"linked_by" uuid NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "links_quantity_positive" CHECK ("project_links"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "project_team_members" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"project_role" "project_team_role" NOT NULL,
	"assigned_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"project_code" text NOT NULL,
	"name" text NOT NULL,
	"client_name" text,
	"description" text,
	"status" "project_status" DEFAULT 'upcoming' NOT NULL,
	"related_project_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"default_currency" char(3) DEFAULT 'EUR' NOT NULL,
	"completed_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quote_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"project_link_id" uuid NOT NULL,
	"product_card_id" uuid NOT NULL,
	"unit_trade_price" numeric(14, 2) NOT NULL,
	"unit_public_price" numeric(14, 2),
	"currency" char(3) DEFAULT 'EUR' NOT NULL,
	"lead_time_days" integer,
	"lead_time_text" text,
	"finish_status" "finish_status_type" DEFAULT 'yellow' NOT NULL,
	"finish_notes" text,
	"ai_needs_check_fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_winning_line" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"rfq_id" uuid,
	"quote_number" text NOT NULL,
	"quote_date" date DEFAULT now() NOT NULL,
	"valid_until" date,
	"source_channel" "quote_source_channel" NOT NULL,
	"status" "quote_status" DEFAULT 'draft_ai_review' NOT NULL,
	"source_blob_url" text,
	"inbound_email_id" uuid,
	"notes" text,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rfq_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"rfq_id" uuid NOT NULL,
	"project_link_id" uuid NOT NULL,
	"product_card_id" uuid NOT NULL,
	"requested_quantity" numeric(12, 2) NOT NULL,
	"snapshot_title" text NOT NULL,
	"snapshot_sku_code" text,
	"snapshot_image_blob_url" text,
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "rfqs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"rfq_number" text NOT NULL,
	"send_mode" "rfq_send_mode" DEFAULT 'auto_email' NOT NULL,
	"status" "rfq_status" DEFAULT 'draft' NOT NULL,
	"email_subject" text NOT NULL,
	"email_body" text,
	"recipient_email" "citext",
	"upload_token_hash" text NOT NULL,
	"upload_token_expires_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "selection_groups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"is_system_default" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"firm_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"device_fingerprint" text NOT NULL,
	"ip_address" "inet",
	"geo_location" text,
	"user_agent" text,
	"is_founder_approved" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"name" text NOT NULL,
	"website_url" text,
	"contact_name" text,
	"contact_phone" text,
	"contact_email" "citext",
	"notes" text,
	"deleted_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_module_permissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"module" "app_module" NOT NULL,
	"can_view" boolean DEFAULT false NOT NULL,
	"can_create" boolean DEFAULT false NOT NULL,
	"can_edit" boolean DEFAULT false NOT NULL,
	"can_delete" boolean DEFAULT false NOT NULL,
	"can_approve" boolean DEFAULT false NOT NULL,
	"can_send_external" boolean DEFAULT false NOT NULL,
	"can_export" boolean DEFAULT false NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"email" "citext" NOT NULL,
	"full_name" text NOT NULL,
	"avatar_blob_url" text,
	"role" "user_role" DEFAULT 'user' NOT NULL,
	"status" "user_status" DEFAULT 'invited' NOT NULL,
	"invited_by" uuid,
	"last_login_at" timestamp with time zone,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zones" (
	"id" uuid PRIMARY KEY NOT NULL,
	"firm_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"canvas_x" double precision DEFAULT 0 NOT NULL,
	"canvas_y" double precision DEFAULT 0 NOT NULL,
	"canvas_width" double precision DEFAULT 480 NOT NULL,
	"canvas_height" double precision DEFAULT 360 NOT NULL,
	"color_token" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_alternative_candidates" ADD CONSTRAINT "ai_alternative_candidates_tray_id_ai_alternative_trays_id_fk" FOREIGN KEY ("tray_id") REFERENCES "public"."ai_alternative_trays"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_alternative_candidates" ADD CONSTRAINT "ai_alternative_candidates_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_alternative_candidates" ADD CONSTRAINT "ai_alternative_candidates_matched_supplier_id_suppliers_id_fk" FOREIGN KEY ("matched_supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_alternative_candidates" ADD CONSTRAINT "ai_alternative_candidates_accepted_card_id_product_cards_id_fk" FOREIGN KEY ("accepted_card_id") REFERENCES "public"."product_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_alternative_candidates" ADD CONSTRAINT "ai_alternative_candidates_accepted_link_id_project_links_id_fk" FOREIGN KEY ("accepted_link_id") REFERENCES "public"."project_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_alternative_trays" ADD CONSTRAINT "ai_alternative_trays_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_alternative_trays" ADD CONSTRAINT "ai_alternative_trays_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_alternative_trays" ADD CONSTRAINT "ai_alternative_trays_source_project_link_id_project_links_id_fk" FOREIGN KEY ("source_project_link_id") REFERENCES "public"."project_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_alternative_trays" ADD CONSTRAINT "ai_alternative_trays_source_card_id_product_cards_id_fk" FOREIGN KEY ("source_card_id") REFERENCES "public"."product_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_alternative_trays" ADD CONSTRAINT "ai_alternative_trays_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_otps" ADD CONSTRAINT "auth_otps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_otps" ADD CONSTRAINT "auth_otps_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_line_notes" ADD CONSTRAINT "boq_line_notes_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_line_notes" ADD CONSTRAINT "boq_line_notes_boq_line_id_boq_lines_id_fk" FOREIGN KEY ("boq_line_id") REFERENCES "public"."boq_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_line_notes" ADD CONSTRAINT "boq_line_notes_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_lines" ADD CONSTRAINT "boq_lines_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_lines" ADD CONSTRAINT "boq_lines_boq_id_boqs_id_fk" FOREIGN KEY ("boq_id") REFERENCES "public"."boqs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_lines" ADD CONSTRAINT "boq_lines_project_link_id_project_links_id_fk" FOREIGN KEY ("project_link_id") REFERENCES "public"."project_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_lines" ADD CONSTRAINT "boq_lines_product_card_id_product_cards_id_fk" FOREIGN KEY ("product_card_id") REFERENCES "public"."product_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_lines" ADD CONSTRAINT "boq_lines_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_lines" ADD CONSTRAINT "boq_lines_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_lines" ADD CONSTRAINT "boq_lines_pending_quote_line_id_quote_lines_id_fk" FOREIGN KEY ("pending_quote_line_id") REFERENCES "public"."quote_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boqs" ADD CONSTRAINT "boqs_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boqs" ADD CONSTRAINT "boqs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boqs" ADD CONSTRAINT "boqs_parent_boq_id_boqs_id_fk" FOREIGN KEY ("parent_boq_id") REFERENCES "public"."boqs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boqs" ADD CONSTRAINT "boqs_promoted_by_users_id_fk" FOREIGN KEY ("promoted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boqs" ADD CONSTRAINT "boqs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_activity_logs" ADD CONSTRAINT "card_activity_logs_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_activity_logs" ADD CONSTRAINT "card_activity_logs_product_card_id_product_cards_id_fk" FOREIGN KEY ("product_card_id") REFERENCES "public"."product_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_activity_logs" ADD CONSTRAINT "card_activity_logs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_activity_logs" ADD CONSTRAINT "card_activity_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_client_comments" ADD CONSTRAINT "card_client_comments_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_client_comments" ADD CONSTRAINT "card_client_comments_product_card_id_product_cards_id_fk" FOREIGN KEY ("product_card_id") REFERENCES "public"."product_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_client_comments" ADD CONSTRAINT "card_client_comments_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_client_comments" ADD CONSTRAINT "card_client_comments_presentation_id_presentations_id_fk" FOREIGN KEY ("presentation_id") REFERENCES "public"."presentations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_client_comments" ADD CONSTRAINT "card_client_comments_presentation_item_id_presentation_items_id_fk" FOREIGN KEY ("presentation_item_id") REFERENCES "public"."presentation_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_tags" ADD CONSTRAINT "document_tags_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_tag_id_document_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."document_tags"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_rules" ADD CONSTRAINT "notification_rules_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_rules" ADD CONSTRAINT "notification_rules_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_audit_logs" ADD CONSTRAINT "permission_audit_logs_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_audit_logs" ADD CONSTRAINT "permission_audit_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_audit_logs" ADD CONSTRAINT "permission_audit_logs_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentation_items" ADD CONSTRAINT "presentation_items_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentation_items" ADD CONSTRAINT "presentation_items_presentation_id_presentations_id_fk" FOREIGN KEY ("presentation_id") REFERENCES "public"."presentations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentation_items" ADD CONSTRAINT "presentation_items_project_link_id_project_links_id_fk" FOREIGN KEY ("project_link_id") REFERENCES "public"."project_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentation_items" ADD CONSTRAINT "presentation_items_product_card_id_product_cards_id_fk" FOREIGN KEY ("product_card_id") REFERENCES "public"."product_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentation_items" ADD CONSTRAINT "presentation_items_paired_with_item_id_presentation_items_id_fk" FOREIGN KEY ("paired_with_item_id") REFERENCES "public"."presentation_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentations" ADD CONSTRAINT "presentations_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentations" ADD CONSTRAINT "presentations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentations" ADD CONSTRAINT "presentations_killed_by_users_id_fk" FOREIGN KEY ("killed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentations" ADD CONSTRAINT "presentations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_cards" ADD CONSTRAINT "product_cards_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_cards" ADD CONSTRAINT "product_cards_selection_group_id_selection_groups_id_fk" FOREIGN KEY ("selection_group_id") REFERENCES "public"."selection_groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_cards" ADD CONSTRAINT "product_cards_source_card_id_product_cards_id_fk" FOREIGN KEY ("source_card_id") REFERENCES "public"."product_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_cards" ADD CONSTRAINT "product_cards_alternative_of_card_id_product_cards_id_fk" FOREIGN KEY ("alternative_of_card_id") REFERENCES "public"."product_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_cards" ADD CONSTRAINT "product_cards_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_cards" ADD CONSTRAINT "product_cards_archived_by_users_id_fk" FOREIGN KEY ("archived_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_cards" ADD CONSTRAINT "product_cards_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_link_zones" ADD CONSTRAINT "project_link_zones_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_link_zones" ADD CONSTRAINT "project_link_zones_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_link_zones" ADD CONSTRAINT "project_link_zones_project_link_id_project_links_id_fk" FOREIGN KEY ("project_link_id") REFERENCES "public"."project_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_link_zones" ADD CONSTRAINT "project_link_zones_zone_id_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."zones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_links" ADD CONSTRAINT "project_links_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_links" ADD CONSTRAINT "project_links_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_links" ADD CONSTRAINT "project_links_product_card_id_product_cards_id_fk" FOREIGN KEY ("product_card_id") REFERENCES "public"."product_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_links" ADD CONSTRAINT "project_links_snapshot_supplier_id_suppliers_id_fk" FOREIGN KEY ("snapshot_supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_links" ADD CONSTRAINT "project_links_active_quote_line_id_quote_lines_id_fk" FOREIGN KEY ("active_quote_line_id") REFERENCES "public"."quote_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_links" ADD CONSTRAINT "project_links_substituted_by_link_id_project_links_id_fk" FOREIGN KEY ("substituted_by_link_id") REFERENCES "public"."project_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_links" ADD CONSTRAINT "project_links_linked_by_users_id_fk" FOREIGN KEY ("linked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_members" ADD CONSTRAINT "project_team_members_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_members" ADD CONSTRAINT "project_team_members_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_members" ADD CONSTRAINT "project_team_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_team_members" ADD CONSTRAINT "project_team_members_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_project_link_id_project_links_id_fk" FOREIGN KEY ("project_link_id") REFERENCES "public"."project_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_product_card_id_product_cards_id_fk" FOREIGN KEY ("product_card_id") REFERENCES "public"."product_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_rfq_id_rfqs_id_fk" FOREIGN KEY ("rfq_id") REFERENCES "public"."rfqs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_inbound_email_id_inbound_emails_id_fk" FOREIGN KEY ("inbound_email_id") REFERENCES "public"."inbound_emails"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_items" ADD CONSTRAINT "rfq_items_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_items" ADD CONSTRAINT "rfq_items_rfq_id_rfqs_id_fk" FOREIGN KEY ("rfq_id") REFERENCES "public"."rfqs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_items" ADD CONSTRAINT "rfq_items_project_link_id_project_links_id_fk" FOREIGN KEY ("project_link_id") REFERENCES "public"."project_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_items" ADD CONSTRAINT "rfq_items_product_card_id_product_cards_id_fk" FOREIGN KEY ("product_card_id") REFERENCES "public"."product_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "selection_groups" ADD CONSTRAINT "selection_groups_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_module_permissions" ADD CONSTRAINT "user_module_permissions_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_module_permissions" ADD CONSTRAINT "user_module_permissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_module_permissions" ADD CONSTRAINT "user_module_permissions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zones" ADD CONSTRAINT "zones_firm_id_firms_id_fk" FOREIGN KEY ("firm_id") REFERENCES "public"."firms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zones" ADD CONSTRAINT "zones_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_candidates_tray_idx" ON "ai_alternative_candidates" USING btree ("firm_id","tray_id");--> statement-breakpoint
CREATE INDEX "auth_otps_user_exp_idx" ON "auth_otps" USING btree ("user_id","expires_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "boq_line_notes_line_idx" ON "boq_line_notes" USING btree ("firm_id","boq_line_id","created_at");--> statement-breakpoint
CREATE INDEX "boq_lines_boq_sort_idx" ON "boq_lines" USING btree ("firm_id","boq_id","sort_order");--> statement-breakpoint
CREATE INDEX "boq_lines_card_idx" ON "boq_lines" USING btree ("firm_id","product_card_id");--> statement-breakpoint
CREATE UNIQUE INDEX "boqs_project_version_uq" ON "boqs" USING btree ("firm_id","project_id","version_number");--> statement-breakpoint
CREATE UNIQUE INDEX "boqs_one_draft_uq" ON "boqs" USING btree ("firm_id","project_id") WHERE status = 'draft';--> statement-breakpoint
CREATE INDEX "cal_card_created_idx" ON "card_activity_logs" USING btree ("firm_id","product_card_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "cal_project_card_created_idx" ON "card_activity_logs" USING btree ("firm_id","project_id","product_card_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "ccc_card_created_idx" ON "card_client_comments" USING btree ("firm_id","product_card_id","created_at");--> statement-breakpoint
CREATE INDEX "ccc_project_created_idx" ON "card_client_comments" USING btree ("firm_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "ccc_presentation_idx" ON "card_client_comments" USING btree ("presentation_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "document_tags_slug_uq" ON "document_tags" USING btree ("firm_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "document_versions_uq" ON "document_versions" USING btree ("document_id","version_number");--> statement-breakpoint
CREATE INDEX "documents_project_tag_idx" ON "documents" USING btree ("firm_id","project_id","tag_id");--> statement-breakpoint
CREATE UNIQUE INDEX "firms_slug_uq" ON "firms" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_provider_msg_uq" ON "inbound_emails" USING btree ("provider_message_id");--> statement-breakpoint
CREATE INDEX "inbound_firm_status_idx" ON "inbound_emails" USING btree ("firm_id","match_status","received_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "notification_rules_uq" ON "notification_rules" USING btree ("firm_id","module","event_key");--> statement-breakpoint
CREATE INDEX "notifications_recipient_idx" ON "notifications" USING btree ("firm_id","recipient_user_id","read_at","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "pal_firm_created_idx" ON "permission_audit_logs" USING btree ("firm_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "pal_firm_target_idx" ON "permission_audit_logs" USING btree ("firm_id","target_user_id");--> statement-breakpoint
CREATE INDEX "pitems_presentation_sort_idx" ON "presentation_items" USING btree ("presentation_id","sort_order");--> statement-breakpoint
CREATE INDEX "pitems_firm_link_idx" ON "presentation_items" USING btree ("firm_id","project_link_id");--> statement-breakpoint
CREATE UNIQUE INDEX "presentations_token_uq" ON "presentations" USING btree ("share_token");--> statement-breakpoint
CREATE INDEX "presentations_project_date_idx" ON "presentations" USING btree ("firm_id","project_id","presentation_date" DESC NULLS LAST,"created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "cards_firm_status_group_idx" ON "product_cards" USING btree ("firm_id","status","selection_group_id");--> statement-breakpoint
CREATE INDEX "cards_firm_supplier_idx" ON "product_cards" USING btree ("firm_id","supplier_id");--> statement-breakpoint
CREATE INDEX "cards_firm_source_idx" ON "product_cards" USING btree ("firm_id","source_card_id");--> statement-breakpoint
CREATE INDEX "cards_search_gin" ON "product_cards" USING gin ("search_vector");--> statement-breakpoint
CREATE UNIQUE INDEX "plz_link_zone_uq" ON "project_link_zones" USING btree ("firm_id","project_link_id","zone_id");--> statement-breakpoint
CREATE INDEX "plz_zone_idx" ON "project_link_zones" USING btree ("firm_id","zone_id");--> statement-breakpoint
CREATE INDEX "links_project_status_idx" ON "project_links" USING btree ("firm_id","project_id","link_status");--> statement-breakpoint
CREATE INDEX "links_firm_card_idx" ON "project_links" USING btree ("firm_id","product_card_id");--> statement-breakpoint
CREATE INDEX "links_tracking_idx" ON "project_links" USING btree ("firm_id","tracking_status","ship_date");--> statement-breakpoint
CREATE UNIQUE INDEX "ptm_uq" ON "project_team_members" USING btree ("firm_id","project_id","user_id","project_role");--> statement-breakpoint
CREATE INDEX "ptm_firm_user_idx" ON "project_team_members" USING btree ("firm_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_firm_code_uq" ON "projects" USING btree ("firm_id","project_code");--> statement-breakpoint
CREATE INDEX "projects_firm_status_updated_idx" ON "projects" USING btree ("firm_id","status","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "quote_lines_quote_idx" ON "quote_lines" USING btree ("firm_id","quote_id");--> statement-breakpoint
CREATE INDEX "quote_lines_link_winning_idx" ON "quote_lines" USING btree ("firm_id","project_link_id","is_winning_line");--> statement-breakpoint
CREATE INDEX "quotes_project_date_idx" ON "quotes" USING btree ("firm_id","project_id","quote_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "quotes_supplier_project_date_idx" ON "quotes" USING btree ("firm_id","supplier_id","project_id","quote_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "quotes_status_idx" ON "quotes" USING btree ("firm_id","status");--> statement-breakpoint
CREATE INDEX "rfq_items_rfq_idx" ON "rfq_items" USING btree ("firm_id","rfq_id");--> statement-breakpoint
CREATE INDEX "rfq_items_link_idx" ON "rfq_items" USING btree ("firm_id","project_link_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rfqs_number_uq" ON "rfqs" USING btree ("firm_id","rfq_number");--> statement-breakpoint
CREATE UNIQUE INDEX "rfqs_token_uq" ON "rfqs" USING btree ("upload_token_hash");--> statement-breakpoint
CREATE INDEX "rfqs_project_supplier_idx" ON "rfqs" USING btree ("firm_id","project_id","supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "selection_groups_slug_uq" ON "selection_groups" USING btree ("firm_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_uq" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_user_revoked_idx" ON "sessions" USING btree ("user_id","revoked_at");--> statement-breakpoint
CREATE INDEX "suppliers_firm_deleted_name_idx" ON "suppliers" USING btree ("firm_id","deleted_at","name");--> statement-breakpoint
CREATE INDEX "suppliers_firm_email_idx" ON "suppliers" USING btree ("firm_id","contact_email");--> statement-breakpoint
CREATE UNIQUE INDEX "ump_firm_user_module_uq" ON "user_module_permissions" USING btree ("firm_id","user_id","module");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "users_firm_status_idx" ON "users" USING btree ("firm_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "zones_project_name_uq" ON "zones" USING btree ("firm_id","project_id","name");--> statement-breakpoint
CREATE INDEX "zones_project_sort_idx" ON "zones" USING btree ("firm_id","project_id","sort_order");