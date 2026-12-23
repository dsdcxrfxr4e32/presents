-- A product in no area is no longer needed by the project, so it counts as one piece (founder, 24 Dec 2026).
UPDATE "project_links" SET "quantity" = 1
WHERE "quantity" <> 1 AND "link_status" = 'dump'
  AND NOT EXISTS (SELECT 1 FROM "project_link_zones" z WHERE z."project_link_id" = "project_links"."id");
