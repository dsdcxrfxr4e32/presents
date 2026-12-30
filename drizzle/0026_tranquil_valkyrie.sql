ALTER TABLE "project_links" DROP CONSTRAINT "links_board_size";--> statement-breakpoint
ALTER TABLE "project_links" ADD CONSTRAINT "links_board_size" CHECK ("project_links"."board_size" between 1 and 2329);--> statement-breakpoint
-- The board's products now sit on its dots, a little wider apart (176 from one to the next, where it was 166).
-- An area keeps as many products side by side as it showed: it is widened where it would otherwise lose one.
UPDATE "zones" SET "canvas_width" = 22 + 176 * floor(("canvas_width" - 26) / 166) WHERE 22 + 176 * floor(("canvas_width" - 26) / 166) > "canvas_width";
--> statement-breakpoint
-- A product's size now follows its photo's own shape. The few sizes set in the hour before start again from the smallest.
UPDATE "project_links" SET "board_size" = 1 WHERE "board_size" <> 1;
