ALTER TABLE "project_link_zones" ADD COLUMN "spot_c" integer;--> statement-breakpoint
ALTER TABLE "project_link_zones" ADD COLUMN "spot_r" integer;--> statement-breakpoint
ALTER TABLE "project_links" DROP CONSTRAINT "links_board_size";--> statement-breakpoint
ALTER TABLE "project_links" ADD CONSTRAINT "links_board_size" CHECK ("project_links"."board_size" between 1 and 6379);
