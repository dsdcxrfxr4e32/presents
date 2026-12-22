ALTER TABLE "presentations" ADD COLUMN "share_slug" text;--> statement-breakpoint
CREATE UNIQUE INDEX "presentations_firm_slug_uq" ON "presentations" USING btree ("firm_id","share_slug");