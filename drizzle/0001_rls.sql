-- Row-Level Security: every tenant table is isolated by firm_id (spec 1.2, 7.2).
-- The app role sets app.current_firm_id per transaction (see src/db/index.ts withTenantContext).
-- FORCE makes the policy apply even to the table owner.
ALTER TABLE firms ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE firms FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON firms USING (id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE users ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE users FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON users USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE auth_otps ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE auth_otps FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON auth_otps USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON sessions USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE user_module_permissions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE user_module_permissions FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON user_module_permissions USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE permission_audit_logs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE permission_audit_logs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON permission_audit_logs USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE projects FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON projects USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE project_team_members ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE project_team_members FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON project_team_members USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE zones ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE zones FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON zones USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE selection_groups ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE selection_groups FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON selection_groups USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE suppliers FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON suppliers USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE product_cards ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE product_cards FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON product_cards USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE project_links ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE project_links FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON project_links USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE project_link_zones ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE project_link_zones FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON project_link_zones USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE card_client_comments ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE card_client_comments FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON card_client_comments USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE card_activity_logs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE card_activity_logs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON card_activity_logs USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE rfqs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rfqs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON rfqs USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE rfq_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rfq_items FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON rfq_items USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE quotes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE quotes FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON quotes USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE quote_lines ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE quote_lines FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON quote_lines USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE presentations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE presentations FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON presentations USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE presentation_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE presentation_items FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON presentation_items USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE boqs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE boqs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON boqs USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE boq_lines ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE boq_lines FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON boq_lines USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE boq_line_notes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE boq_line_notes FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON boq_line_notes USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE document_tags ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE document_tags FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON document_tags USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE documents FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON documents USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE document_versions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE document_versions FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON document_versions USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE ai_alternative_trays ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE ai_alternative_trays FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON ai_alternative_trays USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE ai_alternative_candidates ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE ai_alternative_candidates FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON ai_alternative_candidates USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE notification_rules ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE notification_rules FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON notification_rules USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON notifications USING (firm_id = current_setting('app.current_firm_id', true)::uuid) WITH CHECK (firm_id = current_setting('app.current_firm_id', true)::uuid);--> statement-breakpoint
-- Invariant (spec 2.4.4): a zone reference must belong to the same project as the link.
CREATE OR REPLACE FUNCTION plz_same_project() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM project_links pl JOIN zones z ON z.id = NEW.zone_id
                 WHERE pl.id = NEW.project_link_id AND pl.project_id = NEW.project_id AND z.project_id = NEW.project_id) THEN
    RAISE EXCEPTION 'project_link_zones: link and zone must belong to project %', NEW.project_id;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER plz_same_project_trg BEFORE INSERT OR UPDATE ON project_link_zones FOR EACH ROW EXECUTE FUNCTION plz_same_project();--> statement-breakpoint
-- Trigram indexes for unified global search (spec 7.5).
CREATE INDEX projects_name_trgm ON projects USING gin (name gin_trgm_ops);--> statement-breakpoint
CREATE INDEX suppliers_name_trgm ON suppliers USING gin (name gin_trgm_ops);--> statement-breakpoint
CREATE INDEX quotes_number_trgm ON quotes USING gin (quote_number gin_trgm_ops);
