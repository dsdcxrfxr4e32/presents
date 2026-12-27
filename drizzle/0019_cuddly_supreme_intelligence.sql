ALTER TABLE "product_cards" ADD COLUMN "off_project_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "product_cards" ADD COLUMN "kept_at" timestamp with time zone;--> statement-breakpoint
-- A product remembers the last time it left a project, however the line went (the × on the board, a deleted project).
CREATE OR REPLACE FUNCTION card_left_project() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE product_cards SET off_project_at = now() WHERE id = OLD.product_card_id;
  RETURN OLD;
END $$;--> statement-breakpoint
CREATE TRIGGER card_left_project AFTER DELETE ON project_links FOR EACH ROW EXECUTE FUNCTION card_left_project();
