ALTER TABLE "item_flags" DROP CONSTRAINT "item_flags_kind";--> statement-breakpoint
ALTER TABLE "presentation_items" ADD COLUMN "client_remark" text;--> statement-breakpoint
ALTER TABLE "item_flags" ADD CONSTRAINT "item_flags_kind" CHECK ("item_flags"."kind" in ('client_yes', 'client_no', 'client_price', 'client_cheaper'));--> statement-breakpoint
ALTER TABLE "presentation_items" ADD CONSTRAINT "pitems_remark" CHECK ("presentation_items"."client_remark" is null or "presentation_items"."client_remark" in ('price', 'cheaper'));