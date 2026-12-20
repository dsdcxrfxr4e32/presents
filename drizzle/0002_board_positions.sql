ALTER TABLE "project_link_zones" ADD COLUMN "canvas_x" double precision;--> statement-breakpoint
ALTER TABLE "project_link_zones" ADD COLUMN "canvas_y" double precision;--> statement-breakpoint
-- Products already placed in an area are on the board's working set, so they are "active" rather than in the unsorted dump.
UPDATE "project_links" SET "link_status" = 'active' WHERE "link_status" = 'dump' AND "id" IN (SELECT "project_link_id" FROM "project_link_zones");
