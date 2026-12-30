ALTER TABLE "project_links" ADD COLUMN "board_size" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_links" ADD COLUMN "loose_x" double precision;--> statement-breakpoint
ALTER TABLE "project_links" ADD COLUMN "loose_y" double precision;--> statement-breakpoint
ALTER TABLE "project_links" ADD CONSTRAINT "links_board_size" CHECK ("project_links"."board_size" between 1 and 3);