/**
 * presents.design database schema.
 * Mirrors the build contract (ffe-procurement-spec.md), section 2, table by table.
 * Every tenant table carries firm_id and is protected by Row-Level Security
 * (see drizzle/0001_rls.sql). Primary keys are UUIDv7, generated in the app.
 */
import { sql } from "drizzle-orm";
import {
  pgTable, pgEnum, pgView, uuid, text, char, integer, smallint, bigint, boolean,
  numeric, date, timestamp, jsonb, doublePrecision, inet, customType,
  index, uniqueIndex, check, type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { uuidv7 } from "uuidv7";

/* ---------- helpers ---------- */

const citext = customType<{ data: string }>({ dataType: () => "citext" });
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

const id = () => uuid("id").primaryKey().$defaultFn(() => uuidv7());
const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () => ts("updated_at").notNull().defaultNow().$onUpdate(() => new Date());
const money = (name: string) => numeric(name, { precision: 14, scale: 2 });
const currency = (name = "currency") => char(name, { length: 3 }).notNull().default("EUR");
const firmId = () => uuid("firm_id").notNull().references(() => firms.id, { onDelete: "restrict" });
const userRef = (name: string) => uuid(name).references(() => users.id);

/* ---------- enums ---------- */

export const userRole = pgEnum("user_role", ["admin", "user"]);
export const userStatus = pgEnum("user_status", ["invited", "active", "revoked"]);
export const appModule = pgEnum("app_module", [
  "capture", "zones", "quotes", "rfq", "presentations", "boq", "tracking", "documents",
]);
export const projectStatus = pgEnum("project_status", ["upcoming", "active", "completed"]);
export const projectTeamRole = pgEnum("project_team_role", [
  "design_lead", "procurement_controller", "presenter",
]);
export const pricingFormulaType = pgEnum("pricing_formula_type", [
  "trade_plus_pct", "trade_plus_fixed", "public_minus_pct", "custom",
]);
export const cardStatus = pgEnum("card_status", ["active", "archived"]);
export const whoOrders = pgEnum("who_orders_type", ["firm", "client"]);
export const finishStatus = pgEnum("finish_status_type", ["green", "yellow", "red"]);
export const trackingStatus = pgEnum("tracking_status_type", [
  "not_ordered", "ordered", "in_production", "in_transit", "delivered", "issue",
]);
export const projectLinkStatus = pgEnum("project_link_status", [
  "dump", "active", "approved", "rejected", "substituted",
  // The studio's own "not this one": off the board and kept in the project archive, like a client's decline.
  "set_aside",
]);
export const cardActivityType = pgEnum("card_activity_type", [
  "viewed", "created", "updated", "linked", "duplicated", "read", "ai_extracted", "rfq_sent",
  "quote_received", "presented", "approved", "rejected", "substituted", "boq_added", "ordered",
  "shipped", "delivered", "archived", "restored", "done",
]);
export const rfqSendMode = pgEnum("rfq_send_mode", ["auto_email", "manual_link"]);
export const rfqStatus = pgEnum("rfq_status", ["draft", "sent", "replied", "closed"]);
export const quoteSourceChannel = pgEnum("quote_source_channel", [
  "email_ai", "supplier_portal", "direct_upload", "manual_entry",
]);
export const quoteStatus = pgEnum("quote_status", [
  "draft_ai_review", "confirmed", "superseded", "rejected",
]);
export const clientDecision = pgEnum("client_decision_type", ["pending", "approved", "rejected"]);
export const boqStatus = pgEnum("boq_status", ["draft", "final", "superseded"]);

/* ---------- 2.2 identity, tenant, permissions ---------- */

export const firms = pgTable("firms", {
  id: id(),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  logoBlobUrl: text("logo_blob_url"),
  brandPrimaryColor: char("brand_primary_color", { length: 7 }).notNull().default("#18181B"),
  brandSecondaryColor: char("brand_secondary_color", { length: 7 }).notNull().default("#F4F4F5"),
  brandAccentColor: char("brand_accent_color", { length: 7 }).notNull().default("#2563EB"),
  contactPhone: text("contact_phone"),
  contactEmail: text("contact_email"),
  websiteUrl: text("website_url"),
  officeAddress: text("office_address"),
  defaultCurrency: currency("default_currency"),
  /** The studio's usual percentage on top of a supplier's price, offered first when a client price is set. Null: not set. */
  defaultMarkupPct: numeric("default_markup_pct", { precision: 7, scale: 2 }),
  billingPlanModel: text("billing_plan_model").notNull().default("per_seat"),
  billingSeatLimit: integer("billing_seat_limit"),
  onboardingCompletedAt: ts("onboarding_completed_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("firms_slug_uq").on(t.slug),
  check("firms_slug_format", sql`${t.slug} ~ '^[a-z0-9-]+$'`),
  check("firms_markup_range", sql`${t.defaultMarkupPct} is null or (${t.defaultMarkupPct} >= 0 and ${t.defaultMarkupPct} <= 1000)`),
]);

export const users = pgTable("users", {
  id: id(),
  firmId: firmId(),
  email: citext("email").notNull(),
  fullName: text("full_name").notNull(),
  avatarBlobUrl: text("avatar_blob_url"),
  role: userRole("role").notNull().default("user"),
  status: userStatus("status").notNull().default("invited"),
  invitedBy: uuid("invited_by").references((): AnyPgColumn => users.id),
  lastLoginAt: ts("last_login_at"),
  revokedBy: uuid("revoked_by").references((): AnyPgColumn => users.id),
  revokedAt: ts("revoked_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("users_email_uq").on(t.email),
  index("users_firm_status_idx").on(t.firmId, t.status),
]);

/**
 * A link that lets one new studio in while new studios are closed (founder, 30 Dec 2026). Not a tenant table: it exists
 * before the studio does, so the app's tenant role is refused it (drizzle/0028) and only src/lib/studio-invites.ts reads it.
 */
export const studioInvites = pgTable("studio_invites", {
  id: id(),
  token: text("token").notNull(),
  /** Who it is for, as the founder's list says it: the email, or his own note on the first links. */
  label: text("label").notNull(),
  /** Where the invitation was emailed; empty for the first links, which were sent by hand. */
  email: citext("email"),
  emailedAt: ts("emailed_at"),
  firmId: uuid("firm_id").references(() => firms.id, { onDelete: "cascade" }),
  usedAt: ts("used_at"),
  cancelledAt: ts("cancelled_at"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("studio_invites_token_uq").on(t.token)]);

export const authOtps = pgTable("auth_otps", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  firmId: firmId(),
  codeHash: text("code_hash").notNull(),
  attempts: smallint("attempts").notNull().default(0),
  expiresAt: ts("expires_at").notNull(),
  consumedAt: ts("consumed_at"),
  createdAt: createdAt(),
}, (t) => [index("auth_otps_user_exp_idx").on(t.userId, t.expiresAt.desc())]);

export const sessions = pgTable("sessions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  firmId: firmId(),
  tokenHash: text("token_hash").notNull(),
  deviceFingerprint: text("device_fingerprint").notNull(),
  ipAddress: inet("ip_address"),
  geoLocation: text("geo_location"),
  userAgent: text("user_agent"),
  isFounderApproved: boolean("is_founder_approved").notNull().default(false),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
  /** Set while the same login is open on another computer; one click there or here swaps them (src/lib/session.ts). */
  pausedAt: ts("paused_at"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("sessions_token_uq").on(t.tokenHash),
  index("sessions_user_revoked_idx").on(t.userId, t.revokedAt),
]);

export const userModulePermissions = pgTable("user_module_permissions", {
  id: id(),
  firmId: firmId(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  module: appModule("module").notNull(),
  canView: boolean("can_view").notNull().default(false),
  canCreate: boolean("can_create").notNull().default(false),
  canEdit: boolean("can_edit").notNull().default(false),
  canDelete: boolean("can_delete").notNull().default(false),
  canApprove: boolean("can_approve").notNull().default(false),
  canSendExternal: boolean("can_send_external").notNull().default(false),
  canExport: boolean("can_export").notNull().default(false),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("ump_firm_user_module_uq").on(t.firmId, t.userId, t.module)]);

export const permissionAuditLogs = pgTable("permission_audit_logs", {
  id: id(),
  firmId: firmId(),
  actorUserId: uuid("actor_user_id").notNull().references(() => users.id),
  targetUserId: uuid("target_user_id").notNull().references(() => users.id),
  action: text("action").notNull(),
  beforeState: jsonb("before_state"),
  afterState: jsonb("after_state"),
  createdAt: createdAt(),
}, (t) => [
  index("pal_firm_created_idx").on(t.firmId, t.createdAt.desc()),
  index("pal_firm_target_idx").on(t.firmId, t.targetUserId),
]);

/* ---------- 2.3 projects, team, zones, taxonomy ---------- */

export const projects = pgTable("projects", {
  id: id(),
  firmId: firmId(),
  projectCode: text("project_code").notNull(),
  name: text("name").notNull(),
  clientName: text("client_name"),
  description: text("description"),
  status: projectStatus("status").notNull().default("active"),
  relatedProjectIds: uuid("related_project_ids").array().notNull().default(sql`'{}'::uuid[]`),
  defaultCurrency: currency("default_currency"),
  completedAt: ts("completed_at"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("projects_firm_code_uq").on(t.firmId, t.projectCode),
  index("projects_firm_status_updated_idx").on(t.firmId, t.status, t.updatedAt.desc()),
]);

export const projectTeamMembers = pgTable("project_team_members", {
  id: id(),
  firmId: firmId(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id),
  projectRole: projectTeamRole("project_role").notNull(),
  assignedBy: uuid("assigned_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("ptm_uq").on(t.firmId, t.projectId, t.userId, t.projectRole),
  index("ptm_firm_user_idx").on(t.firmId, t.userId),
]);

export const zones = pgTable("zones", {
  id: id(),
  firmId: firmId(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  canvasX: doublePrecision("canvas_x").notNull().default(0),
  canvasY: doublePrecision("canvas_y").notNull().default(0),
  canvasWidth: doublePrecision("canvas_width").notNull().default(480),
  canvasHeight: doublePrecision("canvas_height").notNull().default(360),
  colorToken: text("color_token"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("zones_project_name_uq").on(t.firmId, t.projectId, t.name),
  index("zones_project_sort_idx").on(t.firmId, t.projectId, t.sortOrder),
]);

export const selectionGroups = pgTable("selection_groups", {
  id: id(),
  firmId: firmId(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  isSystemDefault: boolean("is_system_default").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("selection_groups_slug_uq").on(t.firmId, t.slug)]);

/* ---------- 2.4 suppliers, master cards, project links ---------- */

export const suppliers = pgTable("suppliers", {
  id: id(),
  firmId: firmId(),
  name: text("name").notNull(),
  websiteUrl: text("website_url"),
  contactName: text("contact_name"),
  contactPhone: text("contact_phone"),
  contactEmail: citext("contact_email"),
  notes: text("notes"),
  deletedAt: ts("deleted_at"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("suppliers_firm_deleted_name_idx").on(t.firmId, t.deletedAt, t.name),
  index("suppliers_firm_email_idx").on(t.firmId, t.contactEmail),
]);

export const productCards = pgTable("product_cards", {
  id: id(),
  firmId: firmId(),
  selectionGroupId: uuid("selection_group_id").notNull().references(() => selectionGroups.id),
  sourceCardId: uuid("source_card_id").references((): AnyPgColumn => productCards.id),
  isAiAlternative: boolean("is_ai_alternative").notNull().default(false),
  alternativeOfCardId: uuid("alternative_of_card_id").references((): AnyPgColumn => productCards.id),
  title: text("title").notNull(),
  skuCode: text("sku_code"),
  brand: text("brand"),
  description: text("description"),
  dimensionsText: text("dimensions_text"),
  materialsText: text("materials_text"),
  finishSpecText: text("finish_spec_text"),
  styleTags: text("style_tags").array().notNull().default(sql`'{}'::text[]`),
  primaryImageBlobUrl: text("primary_image_blob_url"),
  galleryImageBlobUrls: jsonb("gallery_image_blob_urls").$type<string[]>().notNull().default([]),
  sourceUrl: text("source_url"),
  supplierId: uuid("supplier_id").references(() => suppliers.id),
  currency: currency(),
  publicPrice: money("public_price"),
  tradePrice: money("trade_price"),
  clientPrice: money("client_price"),
  pricingFormulaType: pricingFormulaType("pricing_formula_type").notNull().default("trade_plus_pct"),
  pricingFormulaValue: numeric("pricing_formula_value", { precision: 14, scale: 4 }),
  isCustomPrice: boolean("is_custom_price").notNull().default(false),
  aiExtractedAt: ts("ai_extracted_at"),
  aiNeedsCheckFields: jsonb("ai_needs_check_fields").$type<Record<string, boolean>>().notNull().default({}),
  designerComments: text("designer_comments").notNull().default(""),
  status: cardStatus("status").notNull().default("active"),
  archivedAt: ts("archived_at"),
  archivedBy: userRef("archived_by"),
  /** The last time this product left a project, written by the trigger `card_left_project` on `project_links` (founder, 27 Dec 2026: products unused for two months). */
  offProjectAt: ts("off_project_at"),
  /** When the admin last pressed "Keep" in the Library's unused tab; the product is not offered again for two months. */
  keptAt: ts("kept_at"),
  searchVector: tsvector("search_vector").generatedAlwaysAs(sql`to_tsvector('simple',
    coalesce(title,'') || ' ' || coalesce(sku_code,'') || ' ' || coalesce(brand,'') || ' ' ||
    coalesce(materials_text,'') || ' ' || coalesce(finish_spec_text,'') || ' ' || coalesce(designer_comments,''))`),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("cards_firm_status_group_idx").on(t.firmId, t.status, t.selectionGroupId),
  index("cards_firm_supplier_idx").on(t.firmId, t.supplierId),
  index("cards_firm_source_idx").on(t.firmId, t.sourceCardId),
  index("cards_search_gin").using("gin", t.searchVector),
]);

export const projectLinks = pgTable("project_links", {
  id: id(),
  firmId: firmId(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  productCardId: uuid("product_card_id").notNull().references(() => productCards.id),
  quantity: numeric("quantity", { precision: 12, scale: 2 }).notNull().default("1"),
  /** Who places the order for this line (founder, 24 Dec 2026): "studio", "client" or "contractor"; null while undecided. */
  orderedBy: text("ordered_by"),
  /** Set by hand when the studio asked the client about this line outside a link (founder, 24 Dec 2026): it reads "Waiting for approval" until an answer comes. */
  clientAskedAt: timestamp("client_asked_at", { withTimezone: true }),
  /** Noted by hand (founder, 24 Dec 2026): the day the studio asked the supplier for a quote, and the day it came, when that happened outside presents. */
  quoteAskedOn: date("quote_asked_on"),
  quoteReceivedOn: date("quote_received_on"),
  /** "Not needed" (founder, 24 Dec 2026): this line needs no quote from a supplier. Sending a request, or a quote coming in, takes it back. */
  quoteNotNeeded: boolean("quote_not_needed").notNull().default(false),
  /** "Not available" (founder, 28 Dec 2026): the supplier said they cannot supply this product, on their page or, noted by hand, by phone or email. A new request or an accepted price takes it back. */
  quoteUnavailable: boolean("quote_unavailable").notNull().default(false),
  /** The supplier's own words with it, shown in the notes column. */
  quoteUnavailableNote: text("quote_unavailable_note"),
  /** Founder, 28 Dec 2026: a supplier price accepted after the client's yes leaves the client price alone; this keeps what the supplier price was, so the line says "Supplier price up". Cleared when the client price is set again. */
  supplierPriceWas: money("supplier_price_was"),
  /** How many were on the line when it was ordered, kept when the number is changed afterwards (founder, 28 Dec 2026). */
  quantityWhenOrdered: numeric("quantity_when_ordered", { precision: 12, scale: 2 }),
  snapshotTitle: text("snapshot_title").notNull(),
  snapshotSkuCode: text("snapshot_sku_code"),
  snapshotBrand: text("snapshot_brand"),
  snapshotDescription: text("snapshot_description"),
  snapshotDimensionsText: text("snapshot_dimensions_text"),
  snapshotMaterialsText: text("snapshot_materials_text"),
  snapshotFinishSpecText: text("snapshot_finish_spec_text"),
  snapshotImageBlobUrl: text("snapshot_image_blob_url"),
  snapshotSupplierId: uuid("snapshot_supplier_id").references(() => suppliers.id),
  currency: currency(),
  snapshotPublicPrice: money("snapshot_public_price"),
  snapshotTradePrice: money("snapshot_trade_price"),
  snapshotClientPrice: money("snapshot_client_price"),
  pricingFormulaType: pricingFormulaType("pricing_formula_type").notNull().default("trade_plus_pct"),
  pricingFormulaValue: numeric("pricing_formula_value", { precision: 14, scale: 4 }),
  isCustomPrice: boolean("is_custom_price").notNull().default(false),
  whoOrders: whoOrders("who_orders").notNull().default("firm"),
  /** The studio's own note on this product in this project. Never on a client's or supplier's page. */
  notes: text("notes"),
  /** Parts of this line a person should check, set when it was brought in from a studio's own sheet and something couldn't be read with certainty: name, area, price, link, client, quantity, cost. Cleared as each is looked at. */
  checkFields: text("check_fields").array().notNull().default(sql`'{}'::text[]`),
  /** Set while the client's price is a rough estimate: the plus-or-minus percentage the studio gives it. Null for a real price. */
  priceRoughPct: numeric("price_rough_pct", { precision: 5, scale: 2 }),
  activeQuoteLineId: uuid("active_quote_line_id").references((): AnyPgColumn => quoteLines.id),
  finishStatus: finishStatus("finish_status"),
  finishNotes: text("finish_notes"),
  leadTimeDays: integer("lead_time_days"),
  leadTimeText: text("lead_time_text"),
  orderDate: date("order_date"),
  shipDate: date("ship_date"),
  deliveryDate: date("delivery_date"),
  /** "Not ordered" said by hand in the list (founder, 27 Dec 2026): until then the Order status reads "–". */
  notOrderedSaid: boolean("not_ordered_said").notNull().default(false),
  trackingStatus: trackingStatus("tracking_status").notNull().default("not_ordered"),
  linkStatus: projectLinkStatus("link_status").notNull().default("dump"),
  substitutedByLinkId: uuid("substituted_by_link_id").references((): AnyPgColumn => projectLinks.id),
  canvasX: doublePrecision("canvas_x"),
  canvasY: doublePrecision("canvas_y"),
  /** How large the product is drawn on the board, 1, 2 or 3 places wide (founder, 30 Dec 2026). The same in every area it is in. */
  boardSize: integer("board_size").notNull().default(1),
  /** Where it was put on the canvas while in no area (30 Dec 2026). canvas_x and canvas_y hold spots from before, when it always gathered at the top left; nothing reads them. */
  looseX: doublePrecision("loose_x"),
  looseY: doublePrecision("loose_y"),
  linkedBy: uuid("linked_by").notNull().references(() => users.id),
  linkedAt: ts("linked_at").notNull().defaultNow(),
  updatedAt: updatedAt(),
}, (t) => [
  index("links_project_status_idx").on(t.firmId, t.projectId, t.linkStatus),
  index("links_firm_card_idx").on(t.firmId, t.productCardId),
  index("links_tracking_idx").on(t.firmId, t.trackingStatus, t.shipDate),
  check("links_quantity_positive", sql`${t.quantity} > 0`),
  check("links_board_size", sql`${t.boardSize} between 1 and 6379`),
  check("links_rough_range", sql`${t.priceRoughPct} is null or (${t.priceRoughPct} > 0 and ${t.priceRoughPct} <= 100)`),
]);

export const projectLinkZones = pgTable("project_link_zones", {
  id: id(),
  firmId: firmId(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  projectLinkId: uuid("project_link_id").notNull().references(() => projectLinks.id, { onDelete: "cascade" }),
  zoneId: uuid("zone_id").notNull().references(() => zones.id, { onDelete: "cascade" }),
  isHistoricalArchiveRef: boolean("is_historical_archive_ref").notNull().default(false),
  // Where this card sits inside the area's frame on the board, relative to the frame's corner.
  // Each area keeps its own position, so a card in two areas can sit differently in each. Null: auto-placed.
  canvasX: doublePrecision("canvas_x"),
  canvasY: doublePrecision("canvas_y"),
  /** Where it was put inside its area (30 Dec 2026): dots across and down from the area's first spot. Null: it takes the first free spot. */
  spotC: integer("spot_c"),
  spotR: integer("spot_r"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("plz_link_zone_uq").on(t.firmId, t.projectLinkId, t.zoneId),
  index("plz_zone_idx").on(t.firmId, t.zoneId),
]);

export const cardClientComments = pgTable("card_client_comments", {
  id: id(),
  firmId: firmId(),
  productCardId: uuid("product_card_id").notNull().references(() => productCards.id),
  projectId: uuid("project_id").notNull().references(() => projects.id),
  presentationId: uuid("presentation_id").references((): AnyPgColumn => presentations.id),
  presentationItemId: uuid("presentation_item_id").references((): AnyPgColumn => presentationItems.id),
  clientAuthorLabel: text("client_author_label").notNull().default("Client"),
  body: text("body").notNull(),
  createdAt: createdAt(),
}, (t) => [
  index("ccc_card_created_idx").on(t.firmId, t.productCardId, t.createdAt),
  index("ccc_project_created_idx").on(t.firmId, t.projectId, t.createdAt),
  // Public presentation pages read comments ONLY by presentation_id, never by card,
  // so one client never sees another client's comments on a shared master card.
  index("ccc_presentation_idx").on(t.presentationId, t.createdAt),
]);

export const cardActivityLogs = pgTable("card_activity_logs", {
  id: id(),
  firmId: firmId(),
  productCardId: uuid("product_card_id").notNull().references(() => productCards.id),
  projectId: uuid("project_id").references(() => projects.id),
  eventType: cardActivityType("event_type").notNull(),
  actorType: text("actor_type").notNull(),
  actorUserId: userRef("actor_user_id"),
  actorLabel: text("actor_label").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
}, (t) => [
  index("cal_card_created_idx").on(t.firmId, t.productCardId, t.createdAt.desc()),
  index("cal_project_card_created_idx").on(t.firmId, t.projectId, t.productCardId, t.createdAt.desc()),
]);

/* ---------- 2.5 RFQs and quotes ---------- */

export const rfqs = pgTable("rfqs", {
  id: id(),
  firmId: firmId(),
  projectId: uuid("project_id").notNull().references(() => projects.id),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
  rfqNumber: text("rfq_number").notNull(),
  sendMode: rfqSendMode("send_mode").notNull().default("auto_email"),
  status: rfqStatus("status").notNull().default("draft"),
  emailSubject: text("email_subject").notNull(),
  emailBody: text("email_body"),
  recipientEmail: citext("recipient_email"),
  uploadTokenHash: text("upload_token_hash").notNull(),
  uploadTokenExpiresAt: ts("upload_token_expires_at").notNull(),
  sentAt: ts("sent_at"),
  sentBy: userRef("sent_by"),
  /** The last time the studio reminded the supplier of this request (founder, 28 Dec 2026). */
  remindedAt: ts("reminded_at"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("rfqs_number_uq").on(t.firmId, t.rfqNumber),
  uniqueIndex("rfqs_token_uq").on(t.uploadTokenHash),
  index("rfqs_project_supplier_idx").on(t.firmId, t.projectId, t.supplierId),
]);

export const rfqItems = pgTable("rfq_items", {
  id: id(),
  firmId: firmId(),
  rfqId: uuid("rfq_id").notNull().references(() => rfqs.id, { onDelete: "cascade" }),
  projectLinkId: uuid("project_link_id").notNull().references(() => projectLinks.id),
  productCardId: uuid("product_card_id").notNull().references(() => productCards.id),
  requestedQuantity: numeric("requested_quantity", { precision: 12, scale: 2 }).notNull(),
  snapshotTitle: text("snapshot_title").notNull(),
  snapshotSkuCode: text("snapshot_sku_code"),
  snapshotImageBlobUrl: text("snapshot_image_blob_url"),
  notes: text("notes"),
}, (t) => [
  index("rfq_items_rfq_idx").on(t.firmId, t.rfqId),
  index("rfq_items_link_idx").on(t.firmId, t.projectLinkId),
]);

export const inboundEmails = pgTable("inbound_emails", {
  id: id(),
  firmId: uuid("firm_id").references(() => firms.id),
  projectId: uuid("project_id").references(() => projects.id),
  supplierId: uuid("supplier_id").references(() => suppliers.id),
  providerMessageId: text("provider_message_id").notNull(),
  fromEmail: citext("from_email").notNull(),
  toEmail: citext("to_email").notNull(),
  subject: text("subject").notNull(),
  bodyText: text("body_text"),
  /** Kept files, and ones listed but not kept (url "", skipped says why). */
  attachmentBlobUrls: jsonb("attachment_blob_urls")
    .$type<Array<{ url: string; filename: string; mime: string; size?: number; skipped?: "type" | "too_big" | "limit" }>>().notNull().default([]),
  matchStatus: text("match_status").notNull().default("unmatched_needs_triage"),
  /** The quote request the reply answers, when the address or the subject tells (OD-09). */
  rfqId: uuid("rfq_id").references(() => rfqs.id),
  /** Why reading it into a quote didn't work, for the Inbox Triage: no_prices, too_big or failed. */
  readError: text("read_error"),
  handledBy: userRef("handled_by"),
  handledAt: ts("handled_at"),
  receivedAt: ts("received_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("inbound_provider_msg_uq").on(t.providerMessageId),
  index("inbound_firm_status_idx").on(t.firmId, t.matchStatus, t.receivedAt.desc()),
]);

export const quotes = pgTable("quotes", {
  id: id(),
  firmId: firmId(),
  projectId: uuid("project_id").notNull().references(() => projects.id),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
  rfqId: uuid("rfq_id").references(() => rfqs.id),
  quoteNumber: text("quote_number").notNull(),
  quoteDate: date("quote_date").notNull().defaultNow(),
  validUntil: date("valid_until"),
  sourceChannel: quoteSourceChannel("source_channel").notNull(),
  status: quoteStatus("status").notNull().default("draft_ai_review"),
  sourceBlobUrl: text("source_blob_url"),
  inboundEmailId: uuid("inbound_email_id").references(() => inboundEmails.id),
  notes: text("notes"),
  /** Spec 7.4: when the AI read the quote, its own fields (currency, reference, valid until) a person should check. */
  aiNeedsCheckFields: jsonb("ai_needs_check_fields").$type<Record<string, boolean>>().notNull().default({}),
  confirmedBy: userRef("confirmed_by"),
  confirmedAt: ts("confirmed_at"),
  createdBy: userRef("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("quotes_project_date_idx").on(t.firmId, t.projectId, t.quoteDate.desc()),
  index("quotes_supplier_project_date_idx").on(t.firmId, t.supplierId, t.projectId, t.quoteDate.desc()),
  index("quotes_status_idx").on(t.firmId, t.status),
]);

export const quoteLines = pgTable("quote_lines", {
  id: id(),
  firmId: firmId(),
  quoteId: uuid("quote_id").notNull().references(() => quotes.id, { onDelete: "cascade" }),
  projectLinkId: uuid("project_link_id").notNull().references((): AnyPgColumn => projectLinks.id),
  productCardId: uuid("product_card_id").notNull().references(() => productCards.id),
  unitTradePrice: money("unit_trade_price").notNull(),
  unitPublicPrice: money("unit_public_price"),
  currency: currency(),
  leadTimeDays: integer("lead_time_days"),
  leadTimeText: text("lead_time_text"),
  finishStatus: finishStatus("finish_status").notNull().default("yellow"),
  finishNotes: text("finish_notes"),
  aiNeedsCheckFields: jsonb("ai_needs_check_fields").$type<Record<string, boolean>>().notNull().default({}),
  isWinningLine: boolean("is_winning_line").notNull().default(false),
  /** A person accepted this one product of a quote that otherwise still waits (founder, 28 Dec 2026). */
  acceptedAt: ts("accepted_at"),
  /** A person turned this one product of a quote down (founder, 28 Dec 2026: "rejects per item"). */
  rejectedAt: ts("rejected_at"),
  createdAt: createdAt(),
}, (t) => [
  index("quote_lines_quote_idx").on(t.firmId, t.quoteId),
  index("quote_lines_link_winning_idx").on(t.firmId, t.projectLinkId, t.isWinningLine),
]);

/* ---------- 2.6 presentations, BOQ, documents, AI tray, notifications ---------- */

export type FirmBrandingSnapshot = {
  name: string; logo_blob_url: string | null;
  primary_color: string; secondary_color: string; accent_color: string;
  contact_phone: string | null; contact_email: string | null;
  website_url: string | null; office_address: string | null;
};

export const presentations = pgTable("presentations", {
  id: id(),
  firmId: firmId(),
  projectId: uuid("project_id").notNull().references(() => projects.id),
  presentationDate: date("presentation_date").notNull().defaultNow(),
  description: text("description").notNull(),
  title: text("title").notNull(),
  shareToken: text("share_token").notNull(),
  /** The readable last part of the client link, "{project-name}-{8 random characters}". Null on links made before 23 Dec 2026, which open by token only. */
  shareSlug: text("share_slug"),
  isLinkActive: boolean("is_link_active").notNull().default(true),
  killedBy: userRef("killed_by"),
  killedAt: ts("killed_at"),
  frozenFirmBranding: jsonb("frozen_firm_branding").$type<FirmBrandingSnapshot>().notNull(),
  expiresAt: ts("expires_at").notNull(),
  submittedAt: ts("submitted_at"),
  isLockedBySubmission: boolean("is_locked_by_submission").notNull().default(false),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("presentations_token_uq").on(t.shareToken),
  uniqueIndex("presentations_firm_slug_uq").on(t.firmId, t.shareSlug),
  index("presentations_project_date_idx").on(t.firmId, t.projectId, t.presentationDate.desc(), t.createdAt.desc()),
]);

/** Client-safe projection: deliberately has NO supplier, source_url or trade price columns. */
export const presentationItems = pgTable("presentation_items", {
  id: id(),
  firmId: firmId(),
  presentationId: uuid("presentation_id").notNull().references(() => presentations.id, { onDelete: "cascade" }),
  projectLinkId: uuid("project_link_id").notNull().references(() => projectLinks.id),
  productCardId: uuid("product_card_id").notNull().references(() => productCards.id),
  selectionGroupName: text("selection_group_name").notNull(),
  zoneNames: text("zone_names").array().notNull().default(sql`'{}'::text[]`),
  frozenTitle: text("frozen_title").notNull(),
  frozenBrand: text("frozen_brand"),
  frozenDescription: text("frozen_description"),
  frozenDimensionsText: text("frozen_dimensions_text"),
  frozenMaterialsText: text("frozen_materials_text"),
  frozenFinishSpecText: text("frozen_finish_spec_text"),
  frozenImageBlobUrl: text("frozen_image_blob_url"),
  frozenGalleryBlobUrls: jsonb("frozen_gallery_blob_urls").$type<string[]>().notNull().default([]),
  frozenQuantity: numeric("frozen_quantity", { precision: 12, scale: 2 }).notNull(),
  frozenClientPrice: money("frozen_client_price"),
  /** The price was a rough estimate when it was shown: plus or minus this percentage. */
  frozenPriceRoughPct: numeric("frozen_price_rough_pct", { precision: 5, scale: 2 }),
  frozenCurrency: char("frozen_currency", { length: 3 }).notNull().default("EUR"),
  isAiAlternative: boolean("is_ai_alternative").notNull().default(false),
  pairedWithItemId: uuid("paired_with_item_id").references((): AnyPgColumn => presentationItems.id),
  clientDecision: clientDecision("client_decision").notNull().default("pending"),
  /** A remark that is neither yes nor no: "price" (likes it, unsure about the price) or "cheaper" (find something similar but cheaper). */
  clientRemark: text("client_remark"),
  decidedAt: ts("decided_at"),
  sortOrder: integer("sort_order").notNull().default(0),
}, (t) => [
  index("pitems_presentation_sort_idx").on(t.presentationId, t.sortOrder),
  index("pitems_firm_link_idx").on(t.firmId, t.projectLinkId),
  check("pitems_remark", sql`${t.clientRemark} is null or ${t.clientRemark} in ('price', 'cheaper')`),
]);

/**
 * What anyone decided about a product in a project, left on the product as a flag (founder, 22 Dec 2026): today the
 * client's yes or no, given on a presentation link or told to the designer. A flag never changes the product's
 * status; only the studio does that. The newest flag of a product is the one that counts; the older ones are its history.
 */
export const itemFlags = pgTable("item_flags", {
  id: id(),
  firmId: firmId(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  projectLinkId: uuid("project_link_id").notNull().references(() => projectLinks.id, { onDelete: "cascade" }),
  /** client_yes, client_no, client_price (likes it, unsure about the price) or client_cheaper (wants something similar but cheaper). */
  kind: text("kind").notNull(),
  /** link: the client answered on a presentation link. studio: a person in the studio recorded what the client said. */
  via: text("via").notNull(),
  presentationId: uuid("presentation_id").references(() => presentations.id, { onDelete: "cascade" }),
  actorUserId: userRef("actor_user_id"),
  actorLabel: text("actor_label").notNull(),
  createdAt: createdAt(),
}, (t) => [
  index("item_flags_link_idx").on(t.firmId, t.projectLinkId, t.createdAt.desc()),
  check("item_flags_kind", sql`${t.kind} in ('client_yes', 'client_no', 'client_price', 'client_cheaper')`),
  check("item_flags_via", sql`${t.via} in ('link', 'studio')`),
]);

export const boqs = pgTable("boqs", {
  id: id(),
  firmId: firmId(),
  projectId: uuid("project_id").notNull().references(() => projects.id),
  versionNumber: integer("version_number").notNull().default(1),
  status: boqStatus("status").notNull().default("draft"),
  parentBoqId: uuid("parent_boq_id").references((): AnyPgColumn => boqs.id),
  promotedBy: userRef("promoted_by"),
  promotedAt: ts("promoted_at"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("boqs_project_version_uq").on(t.firmId, t.projectId, t.versionNumber),
  uniqueIndex("boqs_one_draft_uq").on(t.firmId, t.projectId).where(sql`status = 'draft'`),
]);

export const boqLines = pgTable("boq_lines", {
  id: id(),
  firmId: firmId(),
  boqId: uuid("boq_id").notNull().references(() => boqs.id, { onDelete: "cascade" }),
  projectLinkId: uuid("project_link_id").notNull().references(() => projectLinks.id),
  productCardId: uuid("product_card_id").notNull().references(() => productCards.id),
  productTitle: text("product_title").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 2 }).notNull(),
  unitPrice: money("unit_price").notNull(),
  lineTotal: numeric("line_total", { precision: 16, scale: 2 })
    .generatedAlwaysAs(sql`round(quantity * unit_price, 2)`),
  currency: currency(),
  supplierId: uuid("supplier_id").references(() => suppliers.id),
  supplierName: text("supplier_name"),
  quoteId: uuid("quote_id").references(() => quotes.id),
  quoteNumber: text("quote_number"),
  finishStatus: finishStatus("finish_status"),
  finishNotes: text("finish_notes"),
  leadTimeText: text("lead_time_text"),
  whoOrders: whoOrders("who_orders").notNull().default("firm"),
  priceChangedFlag: boolean("price_changed_flag").notNull().default(false),
  pendingQuoteLineId: uuid("pending_quote_line_id").references(() => quoteLines.id),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("boq_lines_boq_sort_idx").on(t.firmId, t.boqId, t.sortOrder),
  index("boq_lines_card_idx").on(t.firmId, t.productCardId),
]);

export const boqLineNotes = pgTable("boq_line_notes", {
  id: id(),
  firmId: firmId(),
  boqLineId: uuid("boq_line_id").notNull().references(() => boqLines.id, { onDelete: "cascade" }),
  authorUserId: uuid("author_user_id").notNull().references(() => users.id),
  body: text("body").notNull(),
  createdAt: createdAt(),
}, (t) => [index("boq_line_notes_line_idx").on(t.firmId, t.boqLineId, t.createdAt)]);

export const documentTags = pgTable("document_tags", {
  id: id(),
  firmId: firmId(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  isSystemDefault: boolean("is_system_default").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("document_tags_slug_uq").on(t.firmId, t.slug)]);

export const documents = pgTable("documents", {
  id: id(),
  firmId: firmId(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  tagId: uuid("tag_id").notNull().references(() => documentTags.id),
  currentVersionNumber: integer("current_version_number").notNull().default(1),
  removedAt: ts("removed_at"), // soft-remove (OD-16): version history is always kept
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("documents_project_tag_idx").on(t.firmId, t.projectId, t.tagId)]);

export const documentVersions = pgTable("document_versions", {
  id: id(),
  firmId: firmId(),
  documentId: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
  versionNumber: integer("version_number").notNull(),
  blobUrl: text("blob_url").notNull(),
  filename: text("filename").notNull(),
  mimeType: text("mime_type").notNull(),
  byteSize: bigint("byte_size", { mode: "number" }).notNull(),
  changeNote: text("change_note"),
  uploadedBy: uuid("uploaded_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("document_versions_uq").on(t.documentId, t.versionNumber)]);

export const aiAlternativeTrays = pgTable("ai_alternative_trays", {
  id: id(),
  firmId: firmId(),
  projectId: uuid("project_id").notNull().references(() => projects.id),
  sourceProjectLinkId: uuid("source_project_link_id").notNull().references(() => projectLinks.id),
  sourceCardId: uuid("source_card_id").notNull().references(() => productCards.id),
  searchCriteriaJson: jsonb("search_criteria_json").$type<Record<string, unknown>>().notNull(),
  status: text("status").notNull().default("searching"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
});

export const aiAlternativeCandidates = pgTable("ai_alternative_candidates", {
  id: id(),
  trayId: uuid("tray_id").notNull().references(() => aiAlternativeTrays.id, { onDelete: "cascade" }),
  firmId: firmId(),
  sourceTier: text("source_tier").notNull(),
  matchedSupplierId: uuid("matched_supplier_id").references(() => suppliers.id),
  candidatePayload: jsonb("candidate_payload").$type<Record<string, unknown>>().notNull(),
  decision: text("decision").notNull().default("pending"),
  acceptedCardId: uuid("accepted_card_id").references(() => productCards.id),
  acceptedLinkId: uuid("accepted_link_id").references(() => projectLinks.id),
}, (t) => [index("ai_candidates_tray_idx").on(t.firmId, t.trayId)]);

/**
 * Spec 7.5: one row per AI reading (product capture, quote reading, Find Alternatives). It sets the hourly limits in
 * src/lib/ai-limits.ts and feeds the platform usage summary. user_id is empty for supplier emails read automatically.
 */
export const aiRequests = pgTable("ai_requests", {
  id: id(),
  firmId: firmId(),
  userId: userRef("user_id"),
  feature: text("feature").notNull(),
  createdAt: createdAt(),
}, (t) => [index("ai_requests_firm_user_idx").on(t.firmId, t.userId, t.createdAt.desc())]);

/**
 * Spec 7.5, OD-11: the platform's usage summary, one row per studio, counts only (created in drizzle/0004_ai_requests.sql).
 * It reads every studio, so only readPlatformUsage() in src/db/index.ts reads it, for the founder's Platform page.
 */
export const platformFirmUsage = pgView("platform_firm_usage", {
  firmId: uuid("firm_id").notNull(),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  billingPlanModel: text("billing_plan_model").notNull(),
  billingSeatLimit: integer("billing_seat_limit"),
  createdAt: ts("created_at").notNull(),
  activeUserCount: integer("active_user_count").notNull(),
  invitedUserCount: integer("invited_user_count").notNull(),
  activeProjectCount: integer("active_project_count").notNull(),
  upcomingProjectCount: integer("upcoming_project_count").notNull(),
  aiRequestsThisMonth: integer("ai_requests_this_month").notNull(),
  lastSignInAt: ts("last_sign_in_at"),
}).existing();

export const notificationRules = pgTable("notification_rules", {
  id: id(),
  firmId: firmId(),
  module: appModule("module").notNull(),
  eventKey: text("event_key").notNull(),
  notifyInApp: boolean("notify_in_app").notNull().default(true),
  notifyEmail: boolean("notify_email").notNull().default(false),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
}, (t) => [uniqueIndex("notification_rules_uq").on(t.firmId, t.module, t.eventKey)]);

export const notifications = pgTable("notifications", {
  id: id(),
  firmId: firmId(),
  recipientUserId: uuid("recipient_user_id").notNull().references(() => users.id),
  projectId: uuid("project_id").references(() => projects.id),
  eventKey: text("event_key").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  actionUrl: text("action_url").notNull(),
  readAt: ts("read_at"),
  emailSentAt: ts("email_sent_at"),
  createdAt: createdAt(),
}, (t) => [index("notifications_recipient_idx").on(t.firmId, t.recipientUserId, t.readAt, t.createdAt.desc())]);

/**
 * Tables protected by Row-Level Security on firm_id. inbound_emails is written before a firm is known (by the owner
 * connection); its rows without a firm stay invisible to every studio.
 */
export const TENANT_TABLES = [
  "users", "auth_otps", "sessions", "user_module_permissions", "permission_audit_logs",
  "projects", "project_team_members", "zones", "selection_groups", "suppliers", "product_cards",
  "project_links", "project_link_zones", "card_client_comments", "card_activity_logs", "rfqs",
  "rfq_items", "quotes", "quote_lines", "presentations", "presentation_items", "boqs", "boq_lines",
  "boq_line_notes", "document_tags", "documents", "document_versions", "ai_alternative_trays",
  "ai_alternative_candidates", "notification_rules", "notifications", "inbound_emails", "ai_requests",
] as const;
