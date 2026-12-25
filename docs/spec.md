# FF&E Procurement & Interior Design Management Platform — Product Specification (Build Contract)

| Metadata | Value |
| :--- | :--- |
| **Document Status** | V1 Build Contract (Pre-Implementation) |
| **Target Builder** | Claude Code (GitHub -> Vercel + Vercel Blob + PostgreSQL) |
| **Last Updated** | 2026-12-20 |
| **Primary Audience** | Senior Full-Stack Engineers, Database Architects, Claude Code |
| **Conventions** | Inline `[LOCKED: OD-XX]` tags cross-reference finalized founder decisions in **Section 8**. All product and architectural decisions are **LOCKED** for implementation. |

---

## 1. Vision and Differentiators

### 1.1 Product Thesis
Interior design firms manage hundreds of FF&E (Furniture, Fixtures, and Equipment) items per project across chaotic spreadsheets, email threads, PDF quotes, and slide decks. Existing tools either trap products inside single-project silos or force clients into clunky portals they refuse to log into.

This platform is a **multi-tenant, desktop-first FF&E procurement and specification workspace** built around five foundational principles:

1. **Projects Are Kings:** Every workflow — spatial dump, room/zone organization, RFQs, quotes, client presentations, BOQ, documents, and delivery tracking — is anchored to a `Project`. Firms start with **zero seed data** (clean empty workspace; only the 10 system default selection groups and 16 predetermined document tags are provisioned per firm).
2. **Zettelkasten Firm-Wide Product Library with Frozen Project Snapshots:** Product specs live once as **Master Cards** in a neutral firm-level space organized by category. Designers experience adding a product directly to a project, while the database creates a `ProjectLink` that freezes price, supplier, and specifications at the moment of linking. Master updates are silent and never corrupt historical projects; cards can be linked into multiple projects without duplication, or explicitly duplicated as a new revision linked back to its source.
3. **Zero-Friction, Fully Branded Client Presentations:** Clients never create accounts and never see a portal. Each presentation is an auto-named (`YYYY-MM-DD + description`), frozen, firm-branded URL showing only curated imagery, specs, and client-facing prices. Supplier identities, source URLs, and wholesale/trade prices are strictly inaccessible at the API and database projection layers.
4. **First-Class Quotes & Multi-Channel Ingestion:** Quotes are dated, auditable entities linked to one or many products, with **newest-quote-wins** pricing and bidirectional finish-status (`green` / `yellow` / `red`) write-back. Quotes enter through three frictionless channels: (a) supplier email replies to a shared project inbox parsed by AI into human-confirmed drafts, (b) dedicated no-login supplier upload links, or (c) direct team PDF/photo upload.
5. **Tactile, High-Craft UI (Programa-Plus):** Modeled on Programa's clean, light, card-based aesthetic and pushed further — hairline borders, softer layered depth, concentric border radii, true freeform canvas for spatial dumping/zoning, top-lit tactile buttons, sub-400ms optimistic updates, and hardware-accelerated micro-interactions.

### 1.2 Multi-Tenancy & Isolation Guarantee
- Every firm is a strictly isolated tenant (`firm_id`) with its own projects, master product library, suppliers, branding, office archive, documents, quotes, and users.
- **Zero data leaks between firms:** Enforced both at the application layer and via PostgreSQL Row-Level Security (RLS) on every tenant-scoped table, plus `firms/{firm_id}/...` object prefixing in Vercel Blob.
- The **only shared layer** is the platform runtime itself (application code, AI extraction pipeline, and optional scraping fallback).
- **One login = one firm:** A user email address belongs to at most one firm. A person working at two firms must use two distinct email addresses.

### 1.3 Commercial Positioning & V1 Scope Boundaries
- **Pricing Floor:** Minimum **60 EUR/seat/month** (top of market range; benchmarked against Atelier $39 USD, Mydoma $58 USD, Programa $71 USD first seat). Per-seat vs. per-active-project models tracked via usage counters with manual invoicing in V1 `[LOCKED: OD-11]`.
- **Billing V1:** Manual invoicing initially; Stripe billing deferred to a later phase.
- **Explicit V1 Non-Goals:**
  - **Mobile application / mobile-optimized workspace:** Parked for 1 month (desktop-first 1280px+ primary).
  - **Client portal / client user accounts:** Explicitly excluded; frozen shareable presentation links only.
  - **Background web scraping / raw HTML archiving:** Explicitly excluded; paste-on-demand URL capture only, storing the URL string and extracted fields.
  - **Automated post-delivery accounting/inventory triggers:** Nothing triggers automatically on item delivery.
  - **ScrapingBee Business Plus ($599/month):** Deferred. Blocked plain HTTP fetches fall back to uploading a page screenshot into the same AI extractor `[LOCKED: OD-12]`.

---

## 2. Entity Model (Every Field)

### 2.1 Global Schema Conventions
- **Database:** PostgreSQL 16+.
- **Primary Keys:** `uuid` using **UUIDv7** (time-ordered, B-tree friendly) generated at application or DB layer.
- **Tenant Scoping:** Every tenant-owned table includes `firm_id uuid NOT NULL REFERENCES firms(id) ON DELETE RESTRICT`, indexed as the leading column of composite indexes `(firm_id, ...)`.
- **Timestamps:** All timestamps are `timestamptz NOT NULL DEFAULT now()`. Dates without time (e.g., `order_date`, `quote_date`) use `date`.
- **Monetary Values:** `numeric(14, 2)` for currency amounts, paired with ISO 4217 `char(3)` currency codes (e.g., `'EUR'`, `'USD'`, `'GBP'`). Percentage formula values use `numeric(7, 4)` (e.g., `25.0000` for 25%).
- **Soft Deletes:** Used where history must remain intact (`suppliers.deleted_at`, `product_cards.status = 'archived'`, `users.status = 'revoked'`).
- **Enum Naming:** PostgreSQL `CREATE TYPE` enums (or `text` with `CHECK` constraints) mirrored 1:1 in TypeScript via Zod/Drizzle.

---

### 2.2 Identity, Tenant & Permissions Entities

#### 2.2.1 `firms` (Tenant)
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `slug` | `text` | `string` | NO | — | `UNIQUE`, lowercase `[a-z0-9-]`, used for inbound email routing |
| `name` | `text` | `string` | NO | — | Company display name |
| `logo_blob_url` | `text` | `string \| null` | YES | `NULL` | Vercel Blob URL (SVG/PNG/WebP) |
| `brand_primary_color` | `char(7)` | `string` | NO | `'#18181B'` | Hex `#RRGGBB` |
| `brand_secondary_color` | `char(7)` | `string` | NO | `'#F4F4F5'` | Hex `#RRGGBB` |
| `brand_accent_color` | `char(7)` | `string` | NO | `'#2563EB'` | Hex `#RRGGBB` |
| `contact_phone` | `text` | `string \| null` | YES | `NULL` | Stamped on every client presentation page |
| `contact_email` | `text` | `string \| null` | YES | `NULL` | Stamped on every client presentation page |
| `website_url` | `text` | `string \| null` | YES | `NULL` | Stamped on every client presentation page |
| `office_address` | `text` | `string \| null` | YES | `NULL` | Multiline address stamped on every client presentation page |
| `default_currency` | `char(3)` | `string` | NO | `'EUR'` | Any worldwide ISO 4217 currency set by firm admin; applies to all prices by default, overridable per BOQ line `[LOCKED: OD-05]` |
| `billing_plan_model` | `text` | `'per_seat' \| 'per_active_project'` | NO | `'per_seat'` | `[LOCKED: OD-11]` |
| `billing_seat_limit` | `integer` | `number \| null` | YES | `NULL` | Manual invoicing usage tracking `[LOCKED: OD-11]` |
| `onboarding_completed_at` | `timestamptz` | `Date \| null` | YES | `NULL` | Set when admin finishes onboarding wizard |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |
| `updated_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(slug)`.

#### 2.2.2 `users`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `email` | `citext` | `string` | NO | — | `UNIQUE` globally (one login = one firm) |
| `full_name` | `text` | `string` | NO | — | |
| `avatar_blob_url` | `text` | `string \| null` | YES | `NULL` | |
| `role` | `user_role` | `'admin' \| 'user'` | NO | `'user'` | First user of a firm is `'admin'` automatically |
| `status` | `user_status` | `'invited' \| 'active' \| 'revoked'` | NO | `'invited'` | |
| `invited_by` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES users(id)` |
| `last_login_at` | `timestamptz` | `Date \| null` | YES | `NULL` | |
| `revoked_by` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES users(id)`, admin-only |
| `revoked_at` | `timestamptz` | `Date \| null` | YES | `NULL` | Logged when revoked |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |
| `updated_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(email)`, `INDEX(firm_id, status)`.
- **Constraint:** Every firm must have at least one active `role = 'admin'` user at all times (enforced in transaction on admin transfer / revocation).

#### 2.2.3 `auth_otps`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `user_id` | `uuid` | `string` | NO | — | `REFERENCES users(id) ON DELETE CASCADE` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `code_hash` | `text` | `string` | NO | — | Argon2id / HMAC-SHA256 hash of 6-digit numeric code |
| `attempts` | `smallint` | `number` | NO | `0` | Lock after 5 failed attempts |
| `expires_at` | `timestamptz` | `Date` | NO | — | `now() + interval '10 minutes'` |
| `consumed_at` | `timestamptz` | `Date \| null` | YES | `NULL` | Single-use |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `INDEX(user_id, expires_at DESC)`.

#### 2.2.4 `sessions`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `user_id` | `uuid` | `string` | NO | — | `REFERENCES users(id) ON DELETE CASCADE` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `token_hash` | `text` | `string` | NO | — | `UNIQUE`, SHA-256 of opaque session cookie |
| `device_fingerprint` | `text` | `string` | NO | — | Machine/browser device identifier for single-device enforcement `[LOCKED: OD-17]` |
| `ip_address` | `inet` | `string \| null` | YES | `NULL` | |
| `geo_location` | `text` | `string \| null` | YES | `NULL` | Resolved city/country for founder dual-device email alert `[LOCKED: OD-17]` |
| `user_agent` | `text` | `string \| null` | YES | `NULL` | |
| `is_founder_approved` | `boolean` | `boolean` | NO | `false` | Set `true` only if platform admin (founder) explicitly approves a 2nd device `[LOCKED: OD-17]` |
| `expires_at` | `timestamptz` | `Date` | NO | — | Sliding 30-day expiry |
| `revoked_at` | `timestamptz` | `Date \| null` | YES | `NULL` | Immediately set on user revocation |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(token_hash)`, `INDEX(user_id, revoked_at)`.
- **Changed by the founder, 25 Dec 2026:** a second computer is no longer blocked and no alert is emailed. The person sees that the login is open on another computer and may log it off and continue, with no new code (`paused_at`, `src/lib/session.ts`, `/login/elsewhere`). What follows is the earlier rule.
- **Single-Device Enforcement:** At most one active session per `user_id` on one machine. A second login attempt from another device is **silently blocked**, and the platform admin (founder) receives an email alert containing `firm.name`, `user.email`/`full_name`, and both `geo_location`s; only the founder decides whether to allow it `[LOCKED: OD-17]`.

#### 2.2.5 `user_module_permissions`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `user_id` | `uuid` | `string` | NO | — | `REFERENCES users(id) ON DELETE CASCADE` |
| `module` | `app_module` | `'capture' \| 'zones' \| 'quotes' \| 'rfq' \| 'presentations' \| 'boq' \| 'tracking' \| 'documents'` | NO | — | Exact 8 modules |
| `can_view` | `boolean` | `boolean` | NO | `false` | Read access to module |
| `can_create` | `boolean` | `boolean` | NO | `false` | Create records in module |
| `can_edit` | `boolean` | `boolean` | NO | `false` | Mutate records in module |
| `can_delete` | `boolean` | `boolean` | NO | `false` | Archive/soft-delete/remove links |
| `can_approve` | `boolean` | `boolean` | NO | `false` | Confirm AI quotes, promote Draft BOQ -> Final |
| `can_send_external` | `boolean` | `boolean` | NO | `false` | Send RFQs, generate/share Presentation links |
| `can_export` | `boolean` | `boolean` | NO | `false` | Export BOQ Excel, download documents |
| `updated_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` (admin) |
| `updated_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(firm_id, user_id, module)`.

#### 2.2.6 `permission_audit_logs`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `actor_user_id` | `uuid` | `string` | NO | — | `REFERENCES users(id)` (admin) |
| `target_user_id` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `action` | `text` | `'user_invited' \| 'user_revoked' \| 'user_restored' \| 'admin_transferred' \| 'permissions_updated'` | NO | — | Immutable log |
| `before_state` | `jsonb` | `Record<string, unknown> \| null` | YES | `NULL` | |
| `after_state` | `jsonb` | `Record<string, unknown> \| null` | YES | `NULL` | |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `INDEX(firm_id, created_at DESC)`, `INDEX(firm_id, target_user_id)`.

---

### 2.3 Project, Team, Zone & Taxonomy Entities

#### 2.3.1 `projects`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `project_code` | `text` | `string` | NO | — | Firm-unique short code e.g. `PRJ-001`, used in RFQ email subjects for reply matching |
| `name` | `text` | `string` | NO | — | |
| `client_name` | `text` | `string \| null` | YES | `NULL` | Display name of client |
| `description` | `text` | `string \| null` | YES | `NULL` | |
| `status` | `project_status` | `'upcoming' \| 'active' \| 'completed'` | NO | `'upcoming'` | See Section 3.2 state machine |
| `related_project_ids` | `uuid[]` | `string[]` | NO | `'{'}'` | Bidirectional traceability pointers to related projects (e.g., new phase past `completed` is always a brand-new project with no data sharing and no hierarchy — just a link on each project's "Related Projects" list) `[LOCKED: OD-07]` |
| `default_currency` | `char(3)` | `string` | NO | `'EUR'` | Default currency for new lines (overridable per line) |
| `completed_at` | `timestamptz` | `Date \| null` | YES | `NULL` | |
| `created_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |
| `updated_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(firm_id, project_code)`, `INDEX(firm_id, status, updated_at DESC)`.

#### 2.3.2 `project_team_members`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `project_id` | `uuid` | `string` | NO | — | `REFERENCES projects(id) ON DELETE CASCADE` |
| `user_id` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `project_role` | `project_team_role` | `'design_lead' \| 'procurement_controller' \| 'presenter'` | NO | — | A user may hold multiple roles on one project `[LOCKED: OD-08]` |
| `assigned_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(firm_id, project_id, user_id, project_role)`, `INDEX(firm_id, user_id)`.

#### 2.3.3 `zones` (Rooms / Zones)
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `project_id` | `uuid` | `string` | NO | — | `REFERENCES projects(id) ON DELETE CASCADE` (exclusive to one project) |
| `name` | `text` | `string` | NO | — | e.g., "Living Room", "Master Bedroom", "Terrace" |
| `sort_order` | `integer` | `number` | NO | `0` | |
| `canvas_x` | `double precision` | `number` | NO | `0` | Freeform canvas frame X coordinate |
| `canvas_y` | `double precision` | `number` | NO | `0` | Freeform canvas frame Y coordinate |
| `canvas_width` | `double precision` | `number` | NO | `480` | Freeform canvas frame width |
| `canvas_height` | `double precision` | `number` | NO | `360` | Freeform canvas frame height |
| `color_token` | `text` | `string \| null` | YES | `NULL` | Subtle zone tint token |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |
| `updated_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(firm_id, project_id, name)`, `INDEX(firm_id, project_id, sort_order)`.

#### 2.3.4 `selection_groups`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `name` | `text` | `string` | NO | — | Predefined 10: Seating, Lighting, Tables, Storage, Textiles, Rugs, Art, Accessories, Bathroom Fixtures, Kitchen Appliances |
| `slug` | `text` | `string` | NO | — | Lowercase slug |
| `is_system_default` | `boolean` | `boolean` | NO | `false` | `true` for the 10 predefined base groups; custom additions are **firm-only forever, no platform-wide suggestions** `[LOCKED: OD-19]` |
| `sort_order` | `integer` | `number` | NO | `0` | |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(firm_id, slug)`.

---

### 2.4 Supplier, Master Card & Project Link Entities

#### 2.4.1 `suppliers`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `name` | `text` | `string` | NO | — | Company / vendor name |
| `website_url` | `text` | `string \| null` | YES | `NULL` | |
| `contact_name` | `text` | `string \| null` | YES | `NULL` | Single contact person per supplier |
| `contact_phone` | `text` | `string \| null` | YES | `NULL` | |
| `contact_email` | `citext` | `string \| null` | YES | `NULL` | Used for RFQ email dispatch & reply matching |
| `notes` | `text` | `string \| null` | YES | `NULL` | Internal firm notes |
| `deleted_at` | `timestamptz` | `Date \| null` | YES | `NULL` | Soft delete: hides from dropdowns, preserves full quote history |
| `created_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |
| `updated_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `INDEX(firm_id, deleted_at, name)`, `INDEX(firm_id, contact_email)`.

#### 2.4.2 `product_cards` (Master Card — Neutral Firm-Level Library)
> **Rule:** No `quantity` field on `product_cards`. Different characteristic (e.g., brown chair vs. red chair) = separate `product_cards` row. Stores `source_url` ONLY (never raw HTML).

| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `selection_group_id` | `uuid` | `string` | NO | — | `REFERENCES selection_groups(id)` — exactly ONE selection group per card |
| `source_card_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES product_cards(id)` — set when duplicated as a new revision |
| `is_ai_alternative` | `boolean` | `boolean` | NO | `false` | `true` if accepted from "Find Alternatives" tray |
| `alternative_of_card_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES product_cards(id)` — original card it sits beside |
| `title` | `text` | `string` | NO | — | Product name |
| `sku_code` | `text` | `string \| null` | YES | `NULL` | Manufacturer / supplier product code |
| `brand` | `text` | `string \| null` | YES | `NULL` | Manufacturer / brand name |
| `description` | `text` | `string \| null` | YES | `NULL` | Descriptive text |
| `dimensions_text` | `text` | `string \| null` | YES | `NULL` | e.g., `W 82 x D 78 x H 74 cm` |
| `materials_text` | `text` | `string \| null` | YES | `NULL` | e.g., `Smoked oak, cognac aniline leather` |
| `finish_spec_text` | `text` | `string \| null` | YES | `NULL` | Color / finish variant distinguishing this card |
| `style_tags` | `text[]` | `string[]` | NO | `'{}'` | Used by AI "Find Alternatives" |
| `primary_image_blob_url` | `text` | `string \| null` | YES | `NULL` | Vercel Blob URL (copied on capture) |
| `gallery_image_blob_urls` | `jsonb` | `string[]` | NO | `'[]'` | Additional Vercel Blob URLs |
| `source_url` | `text` | `string \| null` | YES | `NULL` | Original product URL ONLY (never raw HTML; never shown to clients) |
| `supplier_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES suppliers(id)` (never shown to clients) |
| `currency` | `char(3)` | `string` | NO | `'EUR'` | ISO 4217 |
| `public_price` | `numeric(14,2)` | `string \| null` | YES | `NULL` | RRP / retail price |
| `trade_price` | `numeric(14,2)` | `string \| null` | YES | `NULL` | Wholesale / trade price (never shown to clients) |
| `client_price` | `numeric(14,2)` | `string \| null` | YES | `NULL` | Computed by formula or custom typed |
| `pricing_formula_type` | `pricing_formula_type` | `'trade_plus_pct' \| 'trade_plus_fixed' \| 'public_minus_pct' \| 'custom'` | NO | `'trade_plus_pct'` | Controls `client_price` calculation |
| `pricing_formula_value` | `numeric(14,4)` | `string \| null` | YES | `NULL` | Markup %, fixed fee, or discount % (`NULL` when `'custom'`) |
| `is_custom_price` | `boolean` | `boolean` | NO | `false` | `true` when client price was directly typed (locks formula) |
| `ai_extracted_at` | `timestamptz` | `Date \| null` | YES | `NULL` | Timestamp of paste-on-demand AI extraction |
| `ai_needs_check_fields` | `jsonb` | `Record<string, boolean>` | NO | `'{}'` | Per-field boolean flag e.g. `{"dimensions_text": true, "public_price": true}` — NO confidence scores |
| `designer_comments` | `text` | `string` | NO | `''` | Free-text designer comments visible everywhere the card appears `[LOCKED: OD-14]` |
| `status` | `card_status` | `'active' \| 'archived'` | NO | `'active'` | Rejected cards move to `'archived'` (shared office archive) |
| `archived_at` | `timestamptz` | `Date \| null` | YES | `NULL` | |
| `archived_by` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES users(id)` |
| `search_vector` | `tsvector` | `unknown` | YES | — | Generated tsvector for unified global search |
| `created_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |
| `updated_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `INDEX(firm_id, status, selection_group_id)`, `INDEX(firm_id, supplier_id)`, `INDEX(firm_id, source_card_id)`, `GIN(search_vector)`.

#### 2.4.3 `project_links` (Zettelkasten Link + Frozen Snapshot + Project Procurement State)
> **Rule:** Links a `product_cards` master record to a `projects` record. Holds `quantity`, frozen snapshot fields captured at link time, active quote overrides, and manual tracking dates.

| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `project_id` | `uuid` | `string` | NO | — | `REFERENCES projects(id) ON DELETE CASCADE` |
| `product_card_id` | `uuid` | `string` | NO | — | `REFERENCES product_cards(id)` |
| `quantity` | `numeric(12,2)` | `string` | NO | `1` | `CHECK (quantity > 0)` — lives on link, never on master |
| `snapshot_title` | `text` | `string` | NO | — | Frozen at link time |
| `snapshot_sku_code` | `text` | `string \| null` | YES | `NULL` | Frozen at link time |
| `snapshot_brand` | `text` | `string \| null` | YES | `NULL` | Frozen at link time |
| `snapshot_description` | `text` | `string \| null` | YES | `NULL` | Frozen at link time |
| `snapshot_dimensions_text` | `text` | `string \| null` | YES | `NULL` | Frozen at link time |
| `snapshot_materials_text` | `text` | `string \| null` | YES | `NULL` | Frozen at link time |
| `snapshot_finish_spec_text` | `text` | `string \| null` | YES | `NULL` | Frozen at link time |
| `snapshot_image_blob_url` | `text` | `string \| null` | YES | `NULL` | Frozen at link time |
| `snapshot_supplier_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES suppliers(id)` — frozen at link time, updated by winning quote |
| `currency` | `char(3)` | `string` | NO | `'EUR'` | Per-line currency (can differ per item in same project) |
| `snapshot_public_price` | `numeric(14,2)` | `string \| null` | YES | `NULL` | Frozen at link time |
| `snapshot_trade_price` | `numeric(14,2)` | `string \| null` | YES | `NULL` | Frozen at link time; newest confirmed quote updates link & flags affected BOQ lines for manual price update `[LOCKED: OD-02]` |
| `snapshot_client_price` | `numeric(14,2)` | `string \| null` | YES | `NULL` | Formula-computed or custom locked |
| `pricing_formula_type` | `pricing_formula_type` | `'trade_plus_pct' \| 'trade_plus_fixed' \| 'public_minus_pct' \| 'custom'` | NO | `'trade_plus_pct'` | |
| `pricing_formula_value` | `numeric(14,4)` | `string \| null` | YES | `NULL` | |
| `is_custom_price` | `boolean` | `boolean` | NO | `false` | Locks client price against formula recalculation |
| `who_orders` | `who_orders_type` | `'firm' \| 'client'` | NO | `'firm'` | Set per project link only (no master card default, no override mechanics); anyone with module access can place the order `[LOCKED: OD-01]` |
| `active_quote_line_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES quote_lines(id)` — newest confirmed quote line |
| `finish_status` | `finish_status_type` | `'green' \| 'yellow' \| 'red' \| null` | YES | `NULL` | Written back from active quote line, visible from both directions |
| `finish_notes` | `text` | `string \| null` | YES | `NULL` | Finish availability/swatch note from quote |
| `lead_time_days` | `integer` | `number \| null` | YES | `NULL` | |
| `lead_time_text` | `text` | `string \| null` | YES | `NULL` | e.g., `"6-8 weeks"` |
| `order_date` | `date` | `string \| null` | YES | `NULL` | Manual entry |
| `ship_date` | `date` | `string \| null` | YES | `NULL` | Manual entry |
| `delivery_date` | `date` | `string \| null` | YES | `NULL` | Manual entry (no automatic triggers on delivery) |
| `tracking_status` | `tracking_status_type` | `'not_ordered' \| 'ordered' \| 'in_production' \| 'in_transit' \| 'delivered' \| 'issue'` | NO | `'not_ordered'` | Powers per-project and cross-project tracking boards |
| `link_status` | `project_link_status` | `'dump' \| 'active' \| 'approved' \| 'rejected' \| 'substituted'` | NO | `'dump'` | |
| `substituted_by_link_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES project_links(id)` — old item vanishes from BOQ, stays in project archive |
| `canvas_x` | `double precision` | `number \| null` | YES | `NULL` | Freeform dump canvas X |
| `canvas_y` | `double precision` | `number \| null` | YES | `NULL` | Freeform dump canvas Y |
| `linked_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `linked_at` | `timestamptz` | `Date` | NO | `now()` | |
| `updated_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `INDEX(firm_id, project_id, link_status)`, `INDEX(firm_id, product_card_id)`, `INDEX(firm_id, tracking_status, ship_date)` (cross-project in-transit board).

#### 2.4.4 `project_link_zones` (Many-to-Many Zone Reference)
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `project_id` | `uuid` | `string` | NO | — | `REFERENCES projects(id) ON DELETE CASCADE` |
| `project_link_id` | `uuid` | `string` | NO | — | `REFERENCES project_links(id) ON DELETE CASCADE` |
| `zone_id` | `uuid` | `string` | NO | — | `REFERENCES zones(id) ON DELETE CASCADE` |
| `is_historical_archive_ref` | `boolean` | `boolean` | NO | `false` | When card is archived, historical zone names display as grayed-out read-only labels on the card `[LOCKED: OD-03]` |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(firm_id, project_link_id, zone_id)`, `INDEX(firm_id, zone_id)`.
- **Invariant:** Trigger or composite FK enforces `project_links.project_id = zones.project_id`. Removing a card from one zone deletes only that join row.

#### 2.4.5 `card_client_comments`
> Note: Designer comments live in `product_cards.designer_comments` (free text). Client comments live chronologically here and are rendered on the card everywhere it appears (project board, BOQ, project library, firm library) `[LOCKED: OD-14]`.

| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `product_card_id` | `uuid` | `string` | NO | — | `REFERENCES product_cards(id)` |
| `project_id` | `uuid` | `string` | NO | — | `REFERENCES projects(id)` |
| `presentation_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES presentations(id)` |
| `presentation_item_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES presentation_items(id)` |
| `client_author_label` | `text` | `string` | NO | `'Client'` | Optional name typed by client on presentation link |
| `body` | `text` | `string` | NO | — | |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | Displayed chronologically with timestamp |

- **Indexes:** `INDEX(firm_id, product_card_id, created_at ASC)`, `INDEX(firm_id, project_id, created_at ASC)`.

#### 2.4.6 `card_activity_logs`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `product_card_id` | `uuid` | `string` | NO | — | `REFERENCES product_cards(id)` |
| `project_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES projects(id)` — `NULL` for firm-level events; enables per-project OR firm-wide timeline |
| `event_type` | `card_activity_type` | `'viewed' \| 'created' \| 'updated' \| 'linked' \| 'duplicated' \| 'read' \| 'ai_extracted' \| 'rfq_sent' \| 'quote_received' \| 'presented' \| 'approved' \| 'rejected' \| 'substituted' \| 'boq_added' \| 'ordered' \| 'shipped' \| 'delivered' \| 'archived' \| 'restored' \| 'done'` | NO | — | Records **every view AND every action that changed something** `[LOCKED: OD-18]` |
| `actor_type` | `text` | `'user' \| 'client' \| 'supplier' \| 'system'` | NO | — | |
| `actor_user_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES users(id)` |
| `actor_label` | `text` | `string` | NO | — | Display fallback for client/supplier/system |
| `metadata` | `jsonb` | `Record<string, unknown>` | NO | `'{}'` | Contextual payload (e.g., quote_id, presentation_id, old/new status) |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `INDEX(firm_id, product_card_id, created_at DESC)`, `INDEX(firm_id, project_id, product_card_id, created_at DESC)`.

---

### 2.5 RFQ & Quote Entities

#### 2.5.1 `rfqs` (One per Supplier per Dispatch)
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `project_id` | `uuid` | `string` | NO | — | `REFERENCES projects(id)` |
| `supplier_id` | `uuid` | `string` | NO | — | `REFERENCES suppliers(id)` |
| `rfq_number` | `text` | `string` | NO | — | e.g., `RFQ-PRJ001-004` |
| `send_mode` | `rfq_send_mode` | `'auto_email' \| 'manual_link'` | NO | `'auto_email'` | |
| `status` | `rfq_status` | `'draft' \| 'sent' \| 'replied' \| 'closed'` | NO | `'draft'` | |
| `email_subject` | `text` | `string` | NO | — | Includes `[PRJ-XXX]` project reference for inbound reply matching |
| `email_body` | `text` | `string \| null` | YES | `NULL` | |
| `recipient_email` | `citext` | `string \| null` | YES | `NULL` | Snapshot of supplier contact email |
| `upload_token_hash` | `text` | `string` | NO | — | `UNIQUE`, SHA-256 of supplier upload link token `[LOCKED: OD-13]` |
| `upload_token_expires_at` | `timestamptz` | `Date` | NO | — | Default `+30 days` `[LOCKED: OD-13]` |
| `sent_at` | `timestamptz` | `Date \| null` | YES | `NULL` | |
| `sent_by` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES users(id)` |
| `created_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |
| `updated_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(firm_id, rfq_number)`, `UNIQUE(upload_token_hash)`, `INDEX(firm_id, project_id, supplier_id)`.

#### 2.5.2 `rfq_items`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `rfq_id` | `uuid` | `string` | NO | — | `REFERENCES rfqs(id) ON DELETE CASCADE` |
| `project_link_id` | `uuid` | `string` | NO | — | `REFERENCES project_links(id)` |
| `product_card_id` | `uuid` | `string` | NO | — | `REFERENCES product_cards(id)` |
| `requested_quantity` | `numeric(12,2)` | `string` | NO | — | Snapshot of `project_links.quantity` at RFQ generation |
| `snapshot_title` | `text` | `string` | NO | — | |
| `snapshot_sku_code` | `text` | `string \| null` | YES | `NULL` | |
| `snapshot_image_blob_url` | `text` | `string \| null` | YES | `NULL` | Included in email & supplier form |
| `notes` | `text` | `string \| null` | YES | `NULL` | Optional line note to supplier |

- **Indexes:** `INDEX(firm_id, rfq_id)`, `INDEX(firm_id, project_link_id)`.

#### 2.5.3 `quotes` (First-Class Dated Entity)
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `project_id` | `uuid` | `string` | NO | — | `REFERENCES projects(id)` |
| `supplier_id` | `uuid` | `string` | NO | — | `REFERENCES suppliers(id)` — appears on supplier master card grouped by project |
| `rfq_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES rfqs(id)` if originating from an RFQ |
| `quote_number` | `text` | `string` | NO | — | Supplier's reference or auto-generated `QT-...` |
| `quote_date` | `date` | `string` | NO | `CURRENT_DATE` | Governs "newest quote wins" ordering (tie-break: `confirmed_at DESC`) |
| `valid_until` | `date` | `string \| null` | YES | `NULL` | Optional supplier validity date |
| `source_channel` | `quote_source_channel` | `'email_ai' \| 'supplier_portal' \| 'direct_upload' \| 'manual_entry'` | NO | — | |
| `status` | `quote_status` | `'draft_ai_review' \| 'confirmed' \| 'superseded' \| 'rejected'` | NO | `'draft_ai_review'` | AI-extracted & portal quotes require human confirmation |
| `source_blob_url` | `text` | `string \| null` | YES | `NULL` | Uploaded supplier PDF/photo or email attachment in Vercel Blob |
| `inbound_email_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES inbound_emails(id)` |
| `notes` | `text` | `string \| null` | YES | `NULL` | |
| `confirmed_by` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES users(id)` |
| `confirmed_at` | `timestamptz` | `Date \| null` | YES | `NULL` | |
| `created_by` | `uuid` | `string \| null` | YES | `NULL` | `NULL` if created by inbound email / supplier portal |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |
| `updated_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `INDEX(firm_id, project_id, quote_date DESC)`, `INDEX(firm_id, supplier_id, project_id, quote_date DESC)`, `INDEX(firm_id, status)`.

#### 2.5.4 `quote_lines`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `quote_id` | `uuid` | `string` | NO | — | `REFERENCES quotes(id) ON DELETE CASCADE` |
| `project_link_id` | `uuid` | `string` | NO | — | `REFERENCES project_links(id)` |
| `product_card_id` | `uuid` | `string` | NO | — | `REFERENCES product_cards(id)` |
| `unit_trade_price` | `numeric(14,2)` | `string` | NO | — | Quoted wholesale/trade unit price |
| `unit_public_price` | `numeric(14,2)` | `string \| null` | YES | `NULL` | Optional quoted RRP |
| `currency` | `char(3)` | `string` | NO | `'EUR'` | ISO 4217 |
| `lead_time_days` | `integer` | `number \| null` | YES | `NULL` | Normalized days for sorting/comparison |
| `lead_time_text` | `text` | `string \| null` | YES | `NULL` | Display string e.g., `"4-6 weeks"` |
| `finish_status` | `finish_status_type` | `'green' \| 'yellow' \| 'red'` | NO | `'yellow'` | Green = confirmed/in-stock, Yellow = conditional/sample needed, Red = unavailable/discontinued. Written back to `project_links` |
| `finish_notes` | `text` | `string \| null` | YES | `NULL` | |
| `ai_needs_check_fields` | `jsonb` | `Record<string, boolean>` | NO | `'{}'` | Per-field human check flags from AI extraction |
| `is_winning_line` | `boolean` | `boolean` | NO | `false` | `true` for the newest confirmed quote line for this `project_link_id`; triggers BOQ price-change flag `[LOCKED: OD-02]` |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `INDEX(firm_id, quote_id)`, `INDEX(firm_id, project_link_id, is_winning_line)`.

#### 2.5.5 `inbound_emails`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string \| null` | YES | `NULL` | Resolved via per-RFQ Reply-To token + `[PRJ-XXX]` subject fallback + triage queue `[LOCKED: OD-09]` |
| `project_id` | `uuid` | `string \| null` | YES | `NULL` | Matched via `[PRJ-XXX]` in subject line |
| `supplier_id` | `uuid` | `string \| null` | YES | `NULL` | Matched via `from_email` against firm's `suppliers` |
| `provider_message_id` | `text` | `string` | NO | — | `UNIQUE` idempotency key |
| `from_email` | `citext` | `string` | NO | — | |
| `to_email` | `citext` | `string` | NO | — | |
| `subject` | `text` | `string` | NO | — | |
| `body_text` | `text` | `string \| null` | YES | `NULL` | |
| `attachment_blob_urls` | `jsonb` | `Array<{url: string, filename: string, mime: string}>` | NO | `'[]'` | |
| `match_status` | `text` | `'matched' \| 'unmatched_needs_triage' \| 'processed' \| 'ignored'` | NO | `'unmatched_needs_triage'` | |
| `received_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(provider_message_id)`, `INDEX(firm_id, match_status, received_at DESC)`.

---

### 2.6 Presentation, BOQ, Document, AI Tray & Notification Entities

#### 2.6.1 `presentations`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `project_id` | `uuid` | `string` | NO | — | `REFERENCES projects(id)` |
| `presentation_date` | `date` | `string` | NO | `CURRENT_DATE` | Used for auto-naming & newest-first sort |
| `description` | `text` | `string` | NO | — | Short label e.g., `"Living & Dining Round 1"` |
| `title` | `text` | `string` | NO | — | Auto-generated `YYYY-MM-DD — {description}` |
| `share_token` | `text` | `string` | NO | — | `UNIQUE`, 32-byte URL-safe random token (no login required) |
| `is_link_active` | `boolean` | `boolean` | NO | `true` | Admin kill-switch sets to `false` |
| `killed_by` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES users(id)` (admin) |
| `killed_at` | `timestamptz` | `Date \| null` | YES | `NULL` | |
| `frozen_firm_branding` | `jsonb` | `FirmBrandingSnapshot` | NO | — | `{name, logo_blob_url, primary_color, secondary_color, accent_color, contact_phone, contact_email, website_url, office_address}` |
| `expires_at` | `timestamptz` | `Date` | NO | — | Expiry timestamp configured in **days and hours** at creation `[LOCKED: OD-21]` |
| `submitted_at` | `timestamptz` | `Date \| null` | YES | `NULL` | Link expires immediately upon client submit (**one-time use**); dead after finalization `[LOCKED: OD-04]` |
| `is_locked_by_submission` | `boolean` | `boolean` | NO | `false` | Flips to `true` when client submits or project BOQ is finalized — no further clicks possible `[LOCKED: OD-04]` |
| `created_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(share_token)`, `INDEX(firm_id, project_id, presentation_date DESC, created_at DESC)`.

#### 2.6.2 `presentation_items` (Frozen Client-Safe Projection)
> **Security Invariant:** This table intentionally omits `supplier_id`, `source_url`, and `trade_price`. The public presentation API queries ONLY `presentations` + `presentation_items` + `card_client_comments`.

| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `presentation_id` | `uuid` | `string` | NO | — | `REFERENCES presentations(id) ON DELETE CASCADE` |
| `project_link_id` | `uuid` | `string` | NO | — | `REFERENCES project_links(id)` |
| `product_card_id` | `uuid` | `string` | NO | — | `REFERENCES product_cards(id)` |
| `selection_group_name` | `text` | `string` | NO | — | Frozen group label |
| `zone_names` | `text[]` | `string[]` | NO | `'{}'` | Frozen zone names at presentation creation |
| `frozen_title` | `text` | `string` | NO | — | |
| `frozen_brand` | `text` | `string \| null` | YES | `NULL` | |
| `frozen_description` | `text` | `string \| null` | YES | `NULL` | |
| `frozen_dimensions_text` | `text` | `string \| null` | YES | `NULL` | |
| `frozen_materials_text` | `text` | `string \| null` | YES | `NULL` | |
| `frozen_finish_spec_text` | `text` | `string \| null` | YES | `NULL` | |
| `frozen_image_blob_url` | `text` | `string \| null` | YES | `NULL` | |
| `frozen_gallery_blob_urls` | `jsonb` | `string[]` | NO | `'[]'` | |
| `frozen_quantity` | `numeric(12,2)` | `string` | NO | — | |
| `frozen_client_price` | `numeric(14,2)` | `string \| null` | YES | `NULL` | Client-facing unit price ONLY |
| `frozen_currency` | `char(3)` | `string` | NO | `'EUR'` | |
| `is_ai_alternative` | `boolean` | `boolean` | NO | `false` | |
| `paired_with_item_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES presentation_items(id)` — renders side-by-side with original |
| `client_decision` | `client_decision_type` | `'pending' \| 'approved' \| 'rejected'` | NO | `'pending'` | Approving one NEVER auto-rejects others |
| `decided_at` | `timestamptz` | `Date \| null` | YES | `NULL` | |
| `sort_order` | `integer` | `number` | NO | `0` | |

- **Indexes:** `INDEX(presentation_id, sort_order)`, `INDEX(firm_id, project_link_id)`.

#### 2.6.3 `boqs` (Bill of Quantities — Versioned)
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `project_id` | `uuid` | `string` | NO | — | `REFERENCES projects(id)` |
| `version_number` | `integer` | `number` | NO | `1` | Monotonic per project (`1, 2, 3...`) |
| `status` | `boq_status` | `'draft' \| 'final' \| 'superseded'` | NO | `'draft'` | At most ONE active `'draft'` per project |
| `parent_boq_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES boqs(id)` |
| `promoted_by` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES users(id)` — any user with BOQ module access can promote |
| `promoted_at` | `timestamptz` | `Date \| null` | YES | `NULL` | |
| `created_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |
| `updated_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(firm_id, project_id, version_number)`, `UNIQUE(firm_id, project_id) WHERE status = 'draft'`.

#### 2.6.4 `boq_lines`
> Every required BOQ line-item field is present: product, quantity, unit price, total, supplier, quote number, finishes, lead time, who-orders, currency, notes (via `boq_line_notes`).

| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `boq_id` | `uuid` | `string` | NO | — | `REFERENCES boqs(id) ON DELETE CASCADE` |
| `project_link_id` | `uuid` | `string` | NO | — | `REFERENCES project_links(id)` |
| `product_card_id` | `uuid` | `string` | NO | — | `REFERENCES product_cards(id)` |
| `product_title` | `text` | `string` | NO | — | |
| `quantity` | `numeric(12,2)` | `string` | NO | — | |
| `unit_price` | `numeric(14,2)` | `string` | NO | — | Client-facing unit price |
| `line_total` | `numeric(16,2)` | `string` | NO | — | Generated/maintained `quantity * unit_price` |
| `currency` | `char(3)` | `string` | NO | `'EUR'` | Defaults to `firms.default_currency`, overridable per line; strict per-currency subtotals only `[LOCKED: OD-05]` |
| `supplier_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES suppliers(id)` |
| `supplier_name` | `text` | `string \| null` | YES | `NULL` | Denormalized for historical stability |
| `quote_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES quotes(id)` |
| `quote_number` | `text` | `string \| null` | YES | `NULL` | |
| `finish_status` | `finish_status_type` | `'green' \| 'yellow' \| 'red' \| null` | YES | `NULL` | |
| `finish_notes` | `text` | `string \| null` | YES | `NULL` | |
| `lead_time_text` | `text` | `string \| null` | YES | `NULL` | |
| `who_orders` | `who_orders_type` | `'firm' \| 'client'` | NO | `'firm'` | Synced from `project_links.who_orders`; anyone with module access can place the order `[LOCKED: OD-01]` |
| `price_changed_flag` | `boolean` | `boolean` | NO | `false` | Displays exclamation mark (`!`) when a newer confirmed quote changes the price; human must manually open line and update price (no auto-spawn draft) `[LOCKED: OD-02]` |
| `pending_quote_line_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES quote_lines(id)` — references newer quote line awaiting manual price update `[LOCKED: OD-02]` |
| `sort_order` | `integer` | `number` | NO | `0` | |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |
| `updated_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `INDEX(firm_id, boq_id, sort_order)`, `INDEX(firm_id, product_card_id)`.
- **Substitution Rule:** When an item is substituted, its `boq_lines` row is deleted from the active Draft BOQ (vanishes from BOQ), while its `project_links` row remains with `link_status = 'substituted'` and `substituted_by_link_id` so it stays findable in the project archive.

#### 2.6.5 `boq_line_notes`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `boq_line_id` | `uuid` | `string` | NO | — | `REFERENCES boq_lines(id) ON DELETE CASCADE` |
| `author_user_id` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `body` | `text` | `string` | NO | — | Free-text note |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | Timestamp + author always shown |

- **Indexes:** `INDEX(firm_id, boq_line_id, created_at ASC)`.

#### 2.6.6 `document_tags`
| Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `name` | `text` | `string` | NO | — | 16 predetermined: `contract`, `floor plan`, `drawing`, `quotation`, `permit`, `invoice`, `specification`, `photo`, `mood board export`, `presentation PDF`, `client approval`, `measurement sheet`, `site photo`, `material sample`, `correspondence`, `other` + firm-custom tags |
| `slug` | `text` | `string` | NO | — | |
| `is_system_default` | `boolean` | `boolean` | NO | `false` | `true` for the 16 predetermined tags; custom tags are **firm-only forever, no platform-wide suggestions** `[LOCKED: OD-19]` |
| `created_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(firm_id, slug)`.

#### 2.6.7 `documents` & `document_versions` (Project-Only, Versioned)
| Table / Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`documents.id`** | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `documents.firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `documents.project_id` | `uuid` | `string` | NO | — | `REFERENCES projects(id) ON DELETE CASCADE` (strictly one project) |
| `documents.title` | `text` | `string` | NO | — | |
| `documents.tag_id` | `uuid` | `string` | NO | — | `REFERENCES document_tags(id)` |
| `documents.current_version_number` | `integer` | `number` | NO | `1` | |
| `documents.created_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `documents.created_at` | `timestamptz` | `Date` | NO | `now()` | |
| `documents.updated_at` | `timestamptz` | `Date` | NO | `now()` | |
| **`document_versions.id`** | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `document_versions.firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `document_versions.document_id` | `uuid` | `string` | NO | — | `REFERENCES documents(id) ON DELETE CASCADE` |
| `document_versions.version_number` | `integer` | `number` | NO | — | `UNIQUE(document_id, version_number)` |
| `document_versions.blob_url` | `text` | `string` | NO | — | Vercel Blob URL under `firms/{firm_id}/projects/{project_id}/docs/...` |
| `document_versions.filename` | `text` | `string` | NO | — | Original filename |
| `document_versions.mime_type` | `text` | `string` | NO | — | |
| `document_versions.byte_size` | `bigint` | `number` | NO | — | |
| `document_versions.change_note` | `text` | `string \| null` | YES | `NULL` | |
| `document_versions.uploaded_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `document_versions.created_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `INDEX(firm_id, project_id, tag_id)`, `UNIQUE(document_id, version_number)`.

#### 2.6.8 `ai_alternative_trays` & `ai_alternative_candidates`
> **Rule:** Nothing is saved to `product_cards` until the designer explicitly accepts a candidate in the review tray. Shortlist is strictly **capped at 3 results** per tray `[LOCKED: OD-20]`.

| Table / Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`ai_alternative_trays.id`** | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `ai_alternative_trays.firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `ai_alternative_trays.project_id` | `uuid` | `string` | NO | — | `REFERENCES projects(id)` |
| `ai_alternative_trays.source_project_link_id` | `uuid` | `string` | NO | — | `REFERENCES project_links(id)` |
| `ai_alternative_trays.source_card_id` | `uuid` | `string` | NO | — | `REFERENCES product_cards(id)` |
| `ai_alternative_trays.search_criteria_json` | `jsonb` | `Record<string, unknown>` | NO | — | Category, material, style, price band extracted from source card |
| `ai_alternative_trays.status` | `text` | `'searching' \| 'ready' \| 'closed' \| 'failed'` | NO | `'searching'` | |
| `ai_alternative_trays.created_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `ai_alternative_trays.created_at` | `timestamptz` | `Date` | NO | `now()` | |
| **`ai_alternative_candidates.id`** | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `ai_alternative_candidates.tray_id` | `uuid` | `string` | NO | — | `REFERENCES ai_alternative_trays(id) ON DELETE CASCADE` |
| `ai_alternative_candidates.firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `ai_alternative_candidates.source_tier` | `text` | `'firm_supplier_master' \| 'open_web'` | NO | — | Firm's supplier master list is ALWAYS searched first |
| `ai_alternative_candidates.matched_supplier_id` | `uuid` | `string \| null` | YES | `NULL` | `REFERENCES suppliers(id)` when from tier 1 |
| `ai_alternative_candidates.candidate_payload` | `jsonb` | `CandidateCardDraft` | NO | — | Proposed title, image URL, source URL, specs, estimated price, rationale |
| `ai_alternative_candidates.decision` | `text` | `'pending' \| 'accepted' \| 'dismissed'` | NO | `'pending'` | |
| `ai_alternative_candidates.accepted_card_id` | `uuid` | `string \| null` | YES | `NULL` | Populated on Accept |
| `ai_alternative_candidates.accepted_link_id` | `uuid` | `string \| null` | YES | `NULL` | Populated on Accept |

#### 2.6.9 `notification_rules` & `notifications`
| Table / Column | PG Type | TS Type | Nullable | Default | Constraints & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`notification_rules.id`** | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `notification_rules.firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `notification_rules.module` | `app_module` | `AppModule` | NO | — | Admin configures per module |
| `notification_rules.event_key` | `text` | `string` | NO | — | e.g., `quote.arrived`, `presentation.item_approved`, `presentation.client_commented`, `boq.promoted_final`, `tracking.item_shipped` |
| `notification_rules.notify_in_app` | `boolean` | `boolean` | NO | `true` | |
| `notification_rules.notify_email` | `boolean` | `boolean` | NO | `false` | |
| `notification_rules.updated_by` | `uuid` | `string` | NO | — | `REFERENCES users(id)` (admin) |
| **`notifications.id`** | `uuid` | `string` | NO | `uuidv7()` | `PRIMARY KEY` |
| `notifications.firm_id` | `uuid` | `string` | NO | — | `REFERENCES firms(id)` |
| `notifications.recipient_user_id` | `uuid` | `string` | NO | — | `REFERENCES users(id)` |
| `notifications.project_id` | `uuid` | `string \| null` | YES | `NULL` | |
| `notifications.event_key` | `text` | `string` | NO | — | |
| `notifications.title` | `text` | `string` | NO | — | |
| `notifications.body` | `text` | `string` | NO | — | |
| `notifications.action_url` | `text` | `string` | NO | — | Deep link inside app |
| `notifications.read_at` | `timestamptz` | `Date \| null` | YES | `NULL` | |
| `notifications.email_sent_at` | `timestamptz` | `Date \| null` | YES | `NULL` | |
| `notifications.created_at` | `timestamptz` | `Date` | NO | `now()` | |

- **Indexes:** `UNIQUE(firm_id, module, event_key)`, `INDEX(firm_id, recipient_user_id, read_at, created_at DESC)`.

---

## 3. Relationships and Rules

### 3.1 Entity Relationship Overview
```text
Firm (tenant: firm_id)
 ├── 1:N Users ── 1:N UserModulePermissions (8 modules)
 ├── 1:N SelectionGroups (10 predefined + custom)
 ├── 1:N DocumentTags (16 predefined + custom)
 ├── 1:N Suppliers (soft-delete; 1 contact person each)
 │     └── 1:N Quotes (firm-level history grouped by project)
 ├── 1:N ProductCards (Master Card — neutral library, no quantity)
 │     ├── 1:1 SelectionGroup
 │     ├── N:1 Supplier (optional default)
 │     ├── 0..1 Self-ref source_card_id (duplication lineage)
 │     ├── 0..1 Self-ref alternative_of_card_id (AI alternative pairing)
 │     ├── 1:N CardClientComments (chronological, visible everywhere)
 │     └── 1:N CardActivityLogs (per-project & firm-wide)
 └── 1:N Projects ("projects are kings")
       ├── 1:N ProjectTeamMembers (design_lead | procurement_controller | presenter)
       ├── 1:N Zones (exclusive to 1 project)
       ├── 1:N ProjectLinks (Zettelkasten link -> ProductCard; holds quantity & frozen snapshot)
       │     ├── M:N Zones via ProjectLinkZones (multi-zone references)
       │     ├── 1:N QuoteLines (newest confirmed quote wins -> writes finishes & trade price)
       │     └── 1:N PresentationItems (frozen client-safe snapshot)
       ├── 1:N RFQs (1 per supplier) ── 1:N RFQItems
       ├── 1:N Quotes ── 1:N QuoteLines
       ├── 1:N Presentations (auto-named YYYY-MM-DD + desc, frozen link)
       ├── 1:N BOQs (versioned: draft -> final -> superseded) ── 1:N BOQLines ── 1:N BOQLineNotes
       └── 1:N Documents (project-only) ── 1:N DocumentVersions
```

### 3.2 Project Lifecycle State Machine
| Status | Allowed Operations | Locked / Prohibited Operations | Allowed Transitions |
| :--- | :--- | :--- | :--- |
| **`upcoming`** | Create project shell, capture/link cards, freeform dump canvas, create/assign zones, internal notes, upload documents | **Quotes locked**, **RFQs locked**, **BOQ promotion locked**, **Tracking locked** | `upcoming -> active` (when client signs) |
| **`active`** | Full pipeline: capture, zones, RFQs, quotes, AI alternatives, presentations, Draft/Final BOQ, tracking, documents | None (subject to user module permissions) | `active -> completed` |
| **`completed`** | **Read-only archive** inside workspace; **existing Presentation links stay alive** until expiry/submission/admin kill; fully searchable from office-wide library | All mutations locked (no new links, edits, RFQs, quotes, BOQ changes, or document uploads) | `completed -> active` (backward transition allowed for phase two). **Moving forward past `completed` always creates a brand-new project** with a "Related Projects" traceability link (no data sharing, no hierarchy) `[LOCKED: OD-07]` |

### 3.3 Master Card, Snapshot, Duplication & Archive Rules
1. **Zettelkasten Linking (No Accidental Copies):** When a designer adds a product from the firm library (or office archive) into a project, the system inserts a `project_links` row pointing to the existing `product_cards.id`. No copy of the master card is created.
2. **Frozen Snapshots & Silent Master Updates:** At the moment a `project_links` row is created, `snapshot_*` fields lock the card's title, specs, image, supplier, and prices. If a designer later edits the Master Card's price or supplier in the firm library, **no notification fires** and existing `project_links` retain their frozen values.
3. **Different Characteristic = Different Card:** A brown chair and a red chair are two distinct `product_cards` rows (not SKU sub-variants under one card).
4. **Duplication (New Revision):** Duplicating a card inside a project creates:
   - A new `product_cards` row with `source_card_id = original.id`, inheriting `supplier_id`, `selection_group_id`, specs, and pricing, with an **empty** `designer_comments` and **zero** copied `card_client_comments` (clean comment thread).
   - A new `project_links` row in the current project inheriting all `project_link_zones` rows of the original link `[LOCKED: OD-10]`.
5. **`who_orders` Per Project Link:** `"Who orders" (firm | client)` is set **per project link only** (no default on the Master Card, no override mechanics). Anyone with module access can place the order, and updating `project_links.who_orders` updates that project's BOQ line directly `[LOCKED: OD-01]`.
6. **AI Extraction Flags (No Confidence Scores):** AI extraction populates `ai_needs_check_fields` as a simple per-field boolean map (`true` = human check needed) at generation time. **Never store or render numeric confidence percentages.** Once a user edits or explicitly acknowledges a flagged field, its flag flips to `false`.
7. **URL-Only Storage:** Only `product_cards.source_url` is stored. Never store raw HTML snapshots, MHTML archives, or run scheduled background crawlers.
8. **Shared Office Archive:** Rejected cards are never hard-deleted. Moving a rejected card to the shared office archive sets `product_cards.status = 'archived'` (per firm), making it searchable and reusable across future projects; archived zone names are shown as **grayed-out read-only labels** on the card `[LOCKED: OD-03]`.

### 3.4 Zones & Selection Groups Rules
1. **Zone Exclusivity:** A `zones` row belongs to exactly one `project_id`.
2. **Multi-Zone References:** A `project_links` item can be linked to 0, 1, or N zones in the same project via `project_link_zones`. Assigning to a second zone is a **reference**, not a move. Removing from one zone deletes only that `project_link_zones` row; the card remains in all other assigned zones and in the project.
3. **One Selection Group per Card:** Every `product_cards` row has exactly one `selection_group_id`. A selection group can span multiple zones within a project (e.g., `Lighting` items appearing in Living Room, Dining Room, and Hallway).
4. **Independent Approval & Explicit Rejection:** Within a selection group on a presentation, a client may approve **zero, one, or multiple** items. Approving item A **never** auto-rejects item B. Rejection must be explicitly clicked per item.
5. **Original + AI Alternative Side-by-Side:** An accepted AI alternative is a full, independent `product_cards` + `project_links` record with `alternative_of_card_id` pointing to the original. Both sit side-by-side in the workspace and presentation, and the client can approve either, both, or neither.

### 3.5 Quote, Pricing & Multi-Currency Rules
1. **Newest Quote Wins & Manual BOQ Price Update:** For any `project_link_id`, among all `quotes` with `status = 'confirmed'` in that project, the line belonging to the quote with the greatest `(quote_date, confirmed_at)` is automatically marked `is_winning_line = true` and all older lines `false`. When a newer quote changes the price of an item already on a BOQ, the system does **NOT** auto-spawn a new draft — it flags the affected BOQ line with an **exclamation mark (`!`)** (`price_changed_flag = true`) and fires a price-change notification so a human opens the line and changes the price manually `[LOCKED: OD-02]`.
2. **Bidirectional Finish Status Sync:** Confirming a quote writes `quote_lines.finish_status` (`green` | `yellow` | `red`) and `finish_notes` onto `project_links.finish_status` / `finish_notes`. Viewing the product card shows the active quote's finish status; viewing the quote shows every linked product line's finish status.
3. **Three Prices on Every Card:** `public_price` (RRP), `trade_price` (wholesale), and `client_price` (client-facing) all coexist on `product_cards` and `project_links`.
4. **Client Price Formula vs. Custom Lock:**
   - `trade_plus_pct`: `client_price = round(trade_price * (1 + value / 100), 2)`
   - `trade_plus_fixed`: `client_price = round(trade_price + value, 2)`
   - `public_minus_pct`: `client_price = round(public_price * (1 - value / 100), 2)`
   - `custom` (`is_custom_price = true`): User directly types `client_price`. The field locks against automatic formula recalculation and displays a subtle `Custom` badge until the user explicitly switches back to a formula `[LOCKED: OD-06]`.
5. **Per-Line Multi-Currency & Firm Default:** Firm admin sets a default currency in admin settings (any worldwide ISO 4217 currency), applied to all prices by default and overridable per line. A single project BOQ can mix currencies (e.g., 5 `USD` lines and 15 `EUR` lines); BOQ rollups display **strict per-currency subtotals only** (no indicative FX grand total) `[LOCKED: OD-05]`.
6. **Supplier Soft-Delete:** Soft-deleting a supplier (`deleted_at IS NOT NULL`) removes it from all active dropdowns and pickers, while keeping all historical `quotes`, `rfqs`, `boq_lines`, and `product_cards` references intact and viewable.

### 3.6 BOQ & Delivery Tracking Rules
1. **Approval Ingestion:** Client approvals from any active presentation automatically append (or update) lines in the project's **Draft BOQ** (creating Draft BOQ v1 if none exists).
2. **Draft-to-Final Promotion:** Any user with `boq.can_approve` (or `boq` module access — see Section 5) can promote the current Draft BOQ to `final`. Promoting marks any previous `final` BOQ as `superseded` and increments `version_number` when the next draft is opened.
3. **Substitutions:** Substituting an item removes the old item from the active Draft BOQ (`boq_lines` deleted) and marks the old `project_links` row `link_status = 'substituted'` with `substituted_by_link_id` pointing to the replacement, keeping it discoverable in the project archive.
4. **Manual Delivery Dates & Zero Auto-Triggers:** `order_date`, `ship_date`, and `delivery_date` are strictly manual inputs. Marking an item `delivered` logs an activity event and updates the tracking board, and **triggers nothing automatically** (no auto-invoicing, no auto-project-completion, no auto-archiving).

---

## 4. Workflows (Capture to BOQ to Delivery)

### 4.1 Firm Onboarding, 6-Digit OTP Auth & Admin Transfer
1. **Self-Serve Onboarding:** Founder/Admin opens `/onboarding`, enters `company_name`, uploads `logo` (stored in Vercel Blob), selects `brand_primary_color` / `brand_secondary_color` / `brand_accent_color`, enters firm contact details (`phone`, `email`, `website`, `office_address`), and enters their own email + name.
2. **Automatic Provisioning:** Inside one DB transaction:
   - Creates `firms` row (with unique `slug`).
   - Seeds the 10 system default `selection_groups` and 16 system default `document_tags` for that `firm_id`. **Zero seed projects, cards, or suppliers.**
   - Creates first `users` row with `role = 'admin'`, `status = 'active'`.
   - Grants all 8 module permissions (all flags `true`) and creates default `notification_rules`.
3. **6-Digit OTP Login & Single-Device Enforcement:**
   - Each person must have their own company email — **no shared credentials** (billing/anti-sharing control).
   - User enters company email on `/login`.
   - Server verifies email exists and `status != 'revoked'`, generates cryptographically random 6-digit code, stores hash in `auth_otps` (10-min TTL, max 5 attempts), emails code via transactional email provider.
   - User enters 6 digits -> server verifies hash, marks OTP consumed, flips `invited -> active` if first login, and checks for an existing active session on another device.
   - **Single-Device Guard:** One account can be logged in on **one machine only**. If an active session exists on another device (and not founder-approved), the second login attempt is **silently blocked**, and the founder (platform admin) receives an email alert with firm name, user, and both locations; only the founder decides whether to allow it `[LOCKED: OD-17]`. Otherwise, server issues `HttpOnly; Secure; SameSite=Lax` session cookie.
4. **Admin User Management & Revocation:**
   - Admin invites users by company email (rejected if email already exists in any firm — one login = one firm) and toggles per-module permissions.
   - Admin-only revocation sets `users.status = 'revoked'`, `revoked_by`, `revoked_at`, revokes all active `sessions` immediately, and writes an immutable `permission_audit_logs` row.
   - Admin can transfer admin rights to another active user in the same firm (atomic transaction + `permission_audit_logs` entry).

### 4.2 Product Capture (Paste-on-Demand AI Extraction)
1. **Trigger:** Designer clicks **Add Product** inside a project (or firm library) and pastes a product URL (or starts blank manually).
2. **On-Demand Fetch & Screenshot Fallback:** Server executes a single plain HTTP `fetch` with standard headers and 10s timeout (no background scraping, no raw HTML saved). Parses DOM text + OpenGraph/JSON-LD metadata + image URLs. If the site blocks plain fetch, the designer uploads a **screenshot of the page**, which runs through the exact same AI extractor. ScrapingBee remains deferred `[LOCKED: OD-12]`.
3. **AI Structured Extraction:** Vercel AI SDK (`generateObject`) extracts `{title, brand, sku_code, description, dimensions_text, materials_text, finish_spec_text, public_price, currency, selection_group_slug, style_tags, image_urls}` AND `ai_needs_check_fields` (boolean flag per uncertain/missing field — **no confidence scores**).
4. **Image Re-Hosting:** Selected product images are fetched once and uploaded to Vercel Blob under `firms/{firm_id}/cards/{card_id}/...` so external vendor hotlinks never break presentations.
5. **Save & Link:** Designer reviews flagged fields (highlighted with quiet amber "Check" indicator), optionally assigns supplier and pricing formula, and saves. System creates `product_cards` (master) + `project_links` (with frozen snapshot + `quantity = 1`) + `card_activity_logs` (`created`, `linked`, `ai_extracted`).

### 4.3 Freeform Dump Canvas & Multi-Zone Assignment
1. Newly captured items land in the project's **Dump** (unassigned area on the true freeform 2D canvas).
2. Designer pans/zooms the canvas, creates **Zone frames** (e.g., Living Room, Kitchen), and drags cards onto zones — or uses the card inspector's multi-select zone picker.
3. Holding `Alt/Option` while dragging (or using the zone checklist) adds the card as a **reference** to an additional zone without removing it from the first zone.
4. Removing a card from Zone A deletes only that `project_link_zones` row; the card remains in Zone B and in the project.

### 4.4 AI "Find Alternatives" Flow
1. **Trigger:** Designer clicks **Find Alternatives** on any card inside a project.
2. **Criteria Extraction:** AI reads the card's `selection_group`, `materials_text`, `style_tags`, `dimensions_text`, and price band (`public_price` / `trade_price` ±25%).
3. **Two-Tier Search (Strict Priority):**
   - **Tier 1 (First):** Searches the firm's own `suppliers` master list (existing firm `product_cards` and supplier websites/catalogs).
   - **Tier 2 (Second):** Searches open web for matching alternatives `[LOCKED: OD-12]`.
4. **Review Tray (Uncommitted, Max 3):** Shortlist is **capped at 3 results** and renders in a slide-over **Review Tray** (`ai_alternative_trays` + `ai_alternative_candidates`) `[LOCKED: OD-20]`. **Nothing is saved to `product_cards` or `project_links` yet.**
5. **Accept:** Clicking **Accept** on a candidate creates an independent `product_cards` row (`is_ai_alternative = true`, `alternative_of_card_id = original.id`) + `project_links` row in the same project & zones, positioned beside the original card. Both can be sent to the client and approved side-by-side.

### 4.5 RFQ Generation (Auto-Email & Manual Link Modes)
> **Guard:** Locked when `project.status = 'upcoming'` or `'completed'`.

1. Designer selects 1..N `project_links` items and clicks **Create RFQ**.
2. **Supplier Grouping:** System groups selected items by `snapshot_supplier_id`. Items missing a supplier are flagged for assignment before proceeding.
3. **One RFQ per Supplier:** For each supplier group, system creates an `rfqs` record + `rfq_items` containing ONLY that supplier's items (photo thumbnail, SKU code, title, requested quantity) and generates a unique `upload_token` for the supplier portal link.
4. **Dispatch Modes:**
   - **Auto-Email Mode:** System renders one branded email per supplier with subject `[PRJ-XXX] Request for Quotation — {rfq_number}`, item table (photo, code, qty), Reply-To set to the shared project inbox, and a direct button to the supplier upload link. Dispatches via transactional email.
   - **Manual Mode:** System generates the copyable supplier RFQ link + formatted item summary; designer copies/pastes into their own email client and sends traditionally, then marks RFQ as `sent`.
5. Logs `rfq_sent` on each included card's `card_activity_logs`.

### 4.6 Multi-Channel Quote Ingestion, Comparison & Newest-Quote-Wins
> **Guard:** Locked when `project.status = 'upcoming'` or `'completed'`.

1. **Channel A — Shared Project Inbox (Email AI):**
   - Supplier replies to the RFQ email. Inbound webhook receives message into `inbound_emails`, matched via per-RFQ Reply-To token + `[PRJ-XXX]` subject-line fallback + Inbox Triage queue `[LOCKED: OD-09]`.
   - Matcher parses `[PRJ-XXX]` from subject -> resolves `project_id`, and matches `from_email` -> `supplier_id`. Unmatched emails go to a Firm Inbox Triage queue.
   - Attachments (PDF/images) are uploaded to Vercel Blob. Vercel AI SDK extracts line items (prices, currency, lead times, finish status `green/yellow/red`, finish notes) + `ai_needs_check_fields` into a `quotes` (`status = 'draft_ai_review'`) + `quote_lines`.
   - Notification fires (`quote.arrived`) per admin module rules.
2. **Channel B — Supplier Upload Link Page:**
   - Supplier opens `/supplier-rfq/{token}` (no login; addressed to supplier by name, displays firm branding + their exact requested items).
   - Supplier types unit price, currency, lead time, selects finish availability (`Available / Green`, `Conditional / Yellow`, `Unavailable / Red`), adds notes, and optionally attaches their formal PDF quote.
   - Submitting creates `quotes` (`status = 'draft_ai_review'`, `source_channel = 'supplier_portal'`) and notifies the team.
3. **Channel C — Direct Team Upload / Manual Entry:**
   - Team member uploads a supplier PDF or photo directly in the project's Quotes tab -> AI extracts into `draft_ai_review` (or user types lines manually).
4. **Human Confirmation & Write-Back:**
   - User with `quotes.can_approve` reviews flagged fields, maps any unmapped lines to `project_links`, and clicks **Confirm Quote**.
   - **Atomic Transaction:**
     1. Sets `quotes.status = 'confirmed'`, `confirmed_by`, `confirmed_at`.
     2. Re-evaluates **Newest Quote Wins** across all confirmed quotes for each affected `project_link_id` by `(quote_date DESC, confirmed_at DESC)`.
     3. For each line where this quote wins: updates `project_links.active_quote_line_id`, `snapshot_trade_price`, `currency`, `finish_status`, `finish_notes`, `lead_time_days`, `lead_time_text`, and recalculates `snapshot_client_price` if not `is_custom_price`. For any affected BOQ line, do **NOT** auto-spawn a new draft — set `price_changed_flag = true` (displays an exclamation mark `!`), link `pending_quote_line_id`, and fire a price-change notification so a human opens the line and changes the price manually `[LOCKED: OD-02]`.
     4. Logs `quote_received` on `card_activity_logs`.
5. **Side-by-Side Supplier Comparison:**
   - On any product card or project Quotes matrix, designer views all confirmed quotes across suppliers side by side: `Supplier`, `Quote Date`, `Unit Trade Price`, `Currency`, `Lead Time`, `Finish Status (green/yellow/red)`, with one-click option to compare or inspect the source PDF.
   - Every confirmed quote automatically appears on the supplier's Master Card (`suppliers` detail page), grouped by project.

### 4.7 Client Presentations & Approval Loop
1. **Creation:** Designer selects items (by zone, selection group, or manual pick), enters a short `description`, and clicks **Create Presentation**.
   - Auto-named `YYYY-MM-DD — {description}`, sorted newest-first in the project's Presentations list.
   - Snapshots firm branding (`frozen_firm_branding`) and client-safe item fields into `presentation_items` (strictly excluding supplier name/link and wholesale price).
   - Configures link expiry in **days and hours** (`expires_at`) `[LOCKED: OD-21]` and generates unique `share_token` URL: `/p/{share_token}`.
2. **Client Experience (No Login, No Portal):**
   - Client opens `/p/{share_token}`. Sees firm logo, brand colors, and contact details (phone, email, website, office address) stamped on every page/header/footer.
   - Items grouped by Zone or Selection Group; AI alternatives sit side-by-side with originals.
   - Per item, client can:
     - Click **Approve** (independent per item; never auto-rejects siblings).
     - Click **Reject** (explicit per item).
     - Post a **Client Comment** (appends to `card_client_comments` with timestamp, immediately visible on the card everywhere in the workspace).
   - **Pre-Finalization vs. Submission Expiry:** Before finalization, the client can keep making changes, and **every change fires a notification to the team** so they can coordinate. The moment the client clicks **Submit** (one-time use) or once the presentation/BOQ is finalized — or when `expires_at` passes — **the link is dead** and no further clicks are possible `[LOCKED: OD-04]`, `[LOCKED: OD-21]`.
3. **Downstream Effects:**
   - **Approved item:** Updates `presentation_items.client_decision = 'approved'`, sets `project_links.link_status = 'approved'`, logs `approved` on `card_activity_logs`, automatically upserts the item into the project's **Draft BOQ**, and fires `presentation.item_approved` notification.
   - **Rejected item:** Updates `presentation_items.client_decision = 'rejected'`, sets `project_links.link_status = 'rejected'`, logs `rejected`. Designer can move rejected cards to the shared office archive (`product_cards.status = 'archived'`).
4. **Admin Kill-Switch:** Admin can click **Revoke Link** at any time (`is_link_active = false`), immediately returning HTTP 410 ("This presentation link is no longer active") to external visitors. Otherwise, links stay alive even when the project moves to `completed`.

### 4.8 BOQ Assembly, Promotion, Versioning & Excel Export
1. **Draft BOQ:** Continuously populated from approved presentation items (and manual additions by BOQ-authorized users). Displays all 11 required columns: Product, Quantity, Unit Price, Total, Supplier, Quote #, Finishes (`green`/`yellow`/`red`), Lead Time, Who Orders (`Firm`/`Client`), Currency, and Notes (expandable chronological list with timestamp + author).
2. **Auto-Updates & Substitutions:**
   - `who_orders` is set per project link (no master card default); anyone with module access can place the order `[LOCKED: OD-01]`. When a newer quote changes a line's price, the line displays an exclamation mark (`!`) + notification for manual human update (no auto-spawned draft) `[LOCKED: OD-02]`.
   - Substituting an item removes the old `boq_lines` row (vanishes from BOQ) and marks the old `project_links` row `substituted` (remains findable in project archive).
3. **Promote Draft -> Final:** Any user with `boq` module access (`boq.can_approve`) clicks **Promote to Final**. Current draft becomes `final` (immutable snapshot), any prior `final` becomes `superseded`, and subsequent changes spawn a new Draft (`version_number + 1`).
4. **Excel Export:** Generates a formatted `.xlsx` workbook via ExcelJS with firm header, all 11 columns, strict per-currency subtotals only (no FX grand total) `[LOCKED: OD-05]`, and finish-status color fills `[LOCKED: OD-15]`.

### 4.9 Order, Shipment & Delivery Tracking
1. Tracking board renders all `approved` / BOQ items with manual editable dates (`order_date`, `ship_date`, `delivery_date`) and `tracking_status` (`not_ordered` -> `ordered` -> `in_production` -> `in_transit` -> `delivered` | `issue`).
2. **Two Views:**
   - **Per-Project Tracking Board:** Inside `Project -> Tracking`.
   - **Firm-Wide Cross-Project In-Transit Board:** Top-level navigation `/tracking` showing all items across active projects currently `in_transit` (filterable by project, supplier, who-orders, expected delivery date).
3. Updating status to `in_transit` fires `tracking.item_shipped` notification (if enabled by admin). Updating to `delivered` logs `delivered` on `card_activity_logs` and **triggers nothing automatically**.

### 4.10 Unified Global Search
- Single command bar (`Cmd+K` / `Ctrl+K` or top-bar input) queries across 4 domains simultaneously, strictly scoped to `firm_id`:
  1. **Projects** (name, code, client name, status — including `completed` read-only archives)
  2. **Office Archive & Master Library** (product title, SKU, brand, materials, finishes, comments)
  3. **Suppliers** (name, contact name, website — including soft-deleted suppliers badged `Archived` so quote history stays findable)
  4. **Quotes** (quote number, supplier name, project code, finish notes)
- Results grouped by entity type with keyboard navigation (`↑`/`↓`/`Enter`) and sub-150ms response time.

---

## 5. Permissions

### 5.1 Identity & Role Model
- **Two Roles Only:** `admin` and `user`. There are **no rigid preset roles** (no hardcoded "Junior Designer" vs "Senior Procurement" tiers).
- **First User = Admin:** The user who completes firm onboarding is automatically `role = 'admin'`.
- **Admin Transfer:** An admin can transfer admin status to another active user in the same firm. The system enforces an invariant of `>= 1 active admin` per firm at all times.
- **One Login = One Firm & No Shared Credentials:** `users.email` is globally unique across the platform. Each person must have their own company email (billing/anti-sharing control), and each account is enforced to **one machine/device at a time** (2nd device silently blocked + founder email alert with firm, user, and both locations) `[LOCKED: OD-17]`.
- **Admin-Only Revocation:** Only an `admin` can revoke a user (`users.status = 'revoked'`). Revocation immediately invalidates all active `sessions` for that user, records `revoked_by` and `revoked_at`, and appends an immutable `permission_audit_logs` record.

### 5.2 Module-Level Permission Matrix
Admins toggle granular actions per user across the exact **8 modules**. Admins implicitly hold all permissions across all modules.

| Module | `can_view` | `can_create` | `can_edit` | `can_delete` | `can_approve` | `can_send_external` | `can_export` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`capture`** | View master library, project dump, archive | Capture URL / create master card / link to project / duplicate / Run AI Alternatives | Edit card specs, designer comments, pricing formula, `who_orders` | Move card to office archive / unlink from project | Accept AI alternative candidates into project | N/A | N/A |
| **`zones`** | View zones & freeform canvas | Create zones | Rename/reposition zones, assign/move cards across zones | Delete empty zone / remove card from zone | N/A | N/A | N/A |
| **`quotes`** | View quotes, supplier quote history, side-by-side comparison | Manual quote entry / direct PDF upload | Edit draft quote lines, finish status, lead times | Reject / discard draft quote | **Confirm draft quote** (triggers newest-quote-wins write-back) | N/A | Download supplier quote PDFs |
| **`rfq`** | View RFQs & status | Create draft RFQs (grouped by supplier) | Edit draft RFQ items & email copy | Delete draft RFQ | N/A | **Send RFQ emails** / generate & share supplier upload links | N/A |
| **`presentations`** | View project presentations & client decisions | Create presentation snapshot | Edit presentation description/order before sharing | Archive/hide internal draft | N/A | **Copy/share frozen client link** | Export Presentation PDF |
| **`boq`** | View Draft & Final BOQ versions & notes | Add manual BOQ line / add free-text line notes | Edit quantities, pricing, substitutions on Draft BOQ | Remove line from Draft BOQ | **Promote Draft BOQ to Final** (anyone with BOQ module approval access) | N/A | **Export BOQ to Excel (`.xlsx`)** |
| **`tracking`** | View per-project & firm-wide in-transit boards | N/A | Update `order_date`, `ship_date`, `delivery_date`, `tracking_status` | N/A | N/A | N/A | Export tracking CSV/Excel |
| **`documents`** | View project documents & version history | Upload new document / upload new version | Edit document title & tags | Soft-remove document `[LOCKED: OD-16]` | N/A | N/A | Download document files |

> **BOQ Promotion Note:** Per founder decision ("Anyone with module access can promote draft to final"), when an admin grants a user `boq` module write access, the UI defaults `boq.can_approve = true` (admin may still uncheck it explicitly if desired).

### 5.3 Admin-Only Capabilities
The following actions check `session.user.role === 'admin'` strictly on the server:
1. Edit Firm Profile & Branding (company name, logo, colors, phone, email, website, office address).
2. Invite users, edit `user_module_permissions`, revoke users, and view `permission_audit_logs`.
3. Transfer Admin rights.
4. Configure per-module `notification_rules` (which stage changes trigger email and/or in-app alerts).
5. **Kill-switch any active Client Presentation link** (`presentations.is_link_active = false`).
6. Manage firm-custom `selection_groups` and `document_tags` (or delegate via admin toggle).
7. Soft-delete `suppliers` from the firm master list.

### 5.4 Project Status Override Rules (Hard Server Guards)
Project status **overrides** user module permissions (including admins):
- **`upcoming`:** Server rejects all mutations to `rfqs`, `quotes`, `quote_lines`, `boqs` promotion, and `tracking` updates with HTTP `409 Conflict` (`PROJECT_STATUS_LOCKED`).
- **`completed`:** Server rejects ALL mutations to project-scoped entities (`zones`, `project_links`, `rfqs`, `quotes`, `presentations` creation, `boqs`, `documents`) with HTTP `409 Conflict` (`PROJECT_ARCHIVED_READ_ONLY`). Existing presentation links remain readable externally unless killed by admin. Re-opening requires transitioning `completed -> active`.

### 5.5 Project Team Assignments vs. Module Permissions
Each project records named assignments in `project_team_members`:
- `design_lead`
- `procurement_controller`
- `presenter`

`[LOCKED: OD-08]` — Team assignments drive **default notification recipients**, dashboard "My Projects" filtering, and ownership badges, while **all non-revoked firm users with the relevant module permission** can view/work on firm projects.

### 5.6 External Unauthenticated Access Scopes
| Surface | Auth Mechanism | Allowed Read Scope | Allowed Write Scope | Hard Prohibitions |
| :--- | :--- | :--- | :--- | :--- |
| **Client Presentation** (`/p/{share_token}`) | Cryptographic `share_token` + `is_link_active = true` + `expires_at > now()` + `submitted_at IS NULL` `[LOCKED: OD-04]`, `[LOCKED: OD-21]` | `presentations.frozen_firm_branding`, `presentation_items` (images, specs, qty, client price, currency), `card_client_comments` for those items | Toggle `presentation_items.client_decision` (`approved`/`rejected`), insert `card_client_comments` | **NEVER** return `supplier_id`, supplier name, `source_url`, `trade_price`, `designer_comments`, other presentations, or other projects |
| **Supplier RFQ Portal** (`/supplier-rfq/{token}`) | `upload_token_hash` match + not expired + RFQ not `closed` | Firm name/logo, supplier name, `rfq_items` (photo, SKU, title, requested qty) | Submit one `quotes` (`status = 'draft_ai_review'`) + `quote_lines` + optional PDF blob upload `[LOCKED: OD-13]` | **NEVER** return client name, `client_price`, other suppliers' quotes, or project BOQ |

---

## 6. UX/UI Specification

### 6.1 Aesthetic Direction: Programa-Plus
Use **Programa** as the structural baseline (clean, light, card-based, minimal, generous whitespace, subtle typography) and **push craft noticeably further**:
- **Thinner borders:** `1px solid` hairline borders at very low contrast (`rgba(15, 23, 42, 0.07)` in light mode; `rgba(255, 255, 255, 0.08)` in dark mode).
- **Softer layered shadows:** Multi-stop ambient + contact shadows instead of single harsh drop shadows.
- **Consistent photo aspect ratios:** Every product card thumbnail enforces a uniform **`4 / 3`** aspect ratio (`object-cover` with neutral `#F6F6F5` matting and `object-contain` toggle in detail view) with subtle concentric rounded corners.
- **Stronger type hierarchy:** Crisp geometric sans (`Inter` or `Geist Sans`) for UI, tabular numerals (`font-variant-numeric: tabular-nums`) on EVERY price, quantity, date, and KPI, and `Geist Mono` / `JetBrains Mono` for SKU codes, project codes (`PRJ-001`), and quote numbers.
- **Intentional whitespace rhythm:** Strict `4px` base grid (`4, 8, 12, 16, 24, 32, 48px`). Generous breathing room inside cards (`16px` padding) and between sections (`24–32px`).
- **Quieter status pills:** Desaturated tinted backgrounds (`8–12%` opacity fill) with high-contrast text and a `6px` crisp dot — never loud neon badges.
- **Subtle material depth:** Elevated surfaces step gently in luminance (`canvas -> surface -> elevated -> popover`) rather than relying on heavy boxes.

### 6.2 Design Tokens (Light Primary + Dark Mode)
```css
:root {
  /* Surfaces (Light Mode - Default) */
  --bg-canvas: #F8F8F7;
  --bg-surface: #FFFFFF;
  --bg-subtle: #F3F3F1;
  --bg-hover: #EFEFED;

  /* Hairlines */
  --border-hairline: rgba(15, 23, 42, 0.07);
  --border-strong: rgba(15, 23, 42, 0.13);

  /* Ink */
  --ink-primary: #141413;
  --ink-secondary: #575753;
  --ink-muted: #8C8C86;

  /* Quiet Status Pills (Finishes & Lifecycle) */
  --pill-green-bg: rgba(22, 163, 74, 0.09);   --pill-green-ink: #15803D;
  --pill-yellow-bg: rgba(202, 138, 4, 0.10);  --pill-yellow-ink: #A16207;
  --pill-red-bg: rgba(220, 38, 38, 0.09);     --pill-red-ink: #B91C1C;
  --pill-neutral-bg: rgba(15, 23, 42, 0.05);  --pill-neutral-ink: #475569;

  /* Elevation Shadows */
  --shadow-card: 0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 12px rgba(15, 23, 42, 0.03);
  --shadow-lift: 0 8px 24px rgba(15, 23, 42, 0.10), 0 2px 6px rgba(15, 23, 42, 0.06);
}

[data-theme="dark"] {
  --bg-canvas: #111110;
  --bg-surface: #191918;
  --bg-subtle: #222220;
  --bg-hover: #2A2A28;
  --border-hairline: rgba(255, 255, 255, 0.08);
  --border-strong: rgba(255, 255, 255, 0.15);
  --ink-primary: #F5F5F4;
  --ink-secondary: #A8A8A2;
  --ink-muted: #6E6E68;
}
```

### 6.3 Tactile Primary Button Specification
Primary action buttons use a **top-lit vertical gradient** and a **four-layer `box-shadow`** (top highlight inset, bottom shade inset, contact shadow, ambient glow), flipping to a **recessed** state on `:active`:

```css
.btn-primary {
  position: relative;
  min-height: 40px; /* Fitts's Law target */
  padding: 0 18px;
  border-radius: 10px;
  border: 1px solid rgba(0, 0, 0, 0.18);
  color: #FFFFFF;
  font-weight: 500;
  background: linear-gradient(180deg, #2B2B29 0%, #181817 100%);
  box-shadow:
    inset 0 1px 0.5px rgba(255, 255, 255, 0.24),  /* 1. Top highlight inset */
    inset 0 -1.5px 1px rgba(0, 0, 0, 0.42),       /* 2. Bottom shade inset */
    0 1px 2px rgba(0, 0, 0, 0.18),                /* 3. Contact shadow */
    0 6px 16px -4px rgba(24, 24, 23, 0.28);       /* 4. Ambient glow */
  transition: transform 120ms cubic-bezier(0.2, 0.8, 0.2, 1),
              box-shadow 120ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.btn-primary:hover {
  background: linear-gradient(180deg, #333330 0%, #1E1E1D 100%);
}

.btn-primary:active {
  transform: translateY(0.5px) scale(0.99);
  background: linear-gradient(180deg, #161615 0%, #232321 100%);
  box-shadow:
    inset 0 2px 4px rgba(0, 0, 0, 0.45),          /* Recessed top shadow */
    inset 0 -1px 0 rgba(255, 255, 255, 0.10),     /* Subtle bottom rim */
    0 0 0 1px rgba(0, 0, 0, 0.08);
}
```
*(In Client Presentations, primary buttons dynamically derive top/bottom gradient stops from `frozen_firm_branding.brand_primary_color` using CSS `color-mix(in oklch, ...)`.)*

### 6.4 Concentric Border-Radius Math
Every nested container obeys strict concentric geometry:
$$R_{\text{outer}} = R_{\text{inner}} + P_{\text{padding}}$$

| Container | Padding (`P`) | Inner Radius (`R_inner`) | Outer Radius (`R_outer`) |
| :--- | :--- | :--- | :--- |
| Product Card -> Photo Frame | `8px` | `10px` | `18px` |
| Modal / Drawer -> Primary Card | `16px` | `12px` | `28px` |
| Zone Frame -> Product Card | `12px` | `18px` | `30px` (clamped at `24px` max for visual poise) |
| Pill Button Group -> Active Segment | `3px` | `7px` | `10px` |
| Toast Item -> Icon Container | `6px` | `6px` | `12px` |

### 6.5 True Freeform Canvas (Dump & Zones)
- Built with pointer-event pan/zoom (`transform: translate3d(x, y, 0) scale(z)`, zoom `0.25x` to `2.0x`, spacebar-drag or two-finger trackpad pan, `Cmd/Ctrl + Scroll` zoom, subtle dot-grid background).
- **Zones** render as resizable, labeled spatial frames on the canvas.
- **Dump Tray / Unassigned Area:** Newly captured cards land neatly tiled in the Dump region until dragged into one or more Zone frames.
- **Multi-Zone Reference Visual:** Dragging a card into a zone assigns it; `Alt+Drag` (or using the "+ Zone" popover) creates a reference in a second zone. Cards in multiple zones show a quiet multi-zone count chip (e.g., `2 zones`) and hovering highlights all sibling instances.
- **View Switcher:** Instant toggle between **Freeform Canvas**, **Zone Grid**, and **Table List** (zero data reload).

### 6.6 Motion, Ergonomics & High-Craft Transitions
Every interaction adheres to:
- **Sub-400ms Optimistic Updates:** Mutations (approve, reject, zone assign, date change, BOQ quantity edit) update UI immediately (`< 16ms` paint, server confirmation `< 400ms`), rolling back cleanly with a toast on error.
- **Instant High-Frequency Controls:** Zero artificial transition delay (`0ms`) on filter chips, tab switches, search input, inline table cells, and checkboxes.
- **Fitts's Law:** Primary action targets are minimum `40px` height (`44px` on client presentations); edge-aligned drawers and bottom-docked selection toolbars maximize hit area.
- **Hick's Law:** Menus trimmed to max 5–7 primary items; secondary actions tucked into contextual overflow (`...`) or `Cmd+K`.

| Interaction / Transition | Implementation Spec | `prefers-reduced-motion: reduce` Fallback |
| :--- | :--- | :--- |
| **Pulse-to-Confirm** | Subtle `1.0 -> 1.03 -> 1.0` scale + ring flash (`220ms`) on save/confirm | Static color/icon confirmation, no scale |
| **Shared-Layout Expand** | Framer Motion `layoutId` morph from Product Card thumbnail/frame into Card Detail Drawer/Modal (`280ms` spring `stiffness: 380, damping: 32`) | Instant `120ms` opacity fade |
| **Crossfade Icons** | `150ms` opacity + slight `scale(0.85 -> 1)` swap (e.g., Copy -> Check, Link -> Unlink) | Instant swap |
| **Rubber-Band Overscroll** | Native elastic overscroll on canvas edges & horizontal carousels | Standard scroll clamp |
| **Masked Reveals** | `clip-path: inset(0 0 100% 0)` -> `inset(0 0 0 0)` (`260ms ease-out`) for presentation headers & AI extraction populated fields | Opacity fade `120ms` |
| **Staged Focus** | Opening card inspector, quote review, or AI Alternatives tray dims backdrop (`rgba(0,0,0,0.28)` + `backdrop-filter: blur(2px)`, `180ms`) | Instant dim without blur animation |
| **Dark-Mode Circular Wipe** | View Transitions API (`document.startViewTransition`) expanding `clip-path: circle(0% at clickX clickY)` -> `circle(150% at clickX clickY)` (`420ms cubic-bezier(0.4, 0, 0.2, 1)`) | Instant theme class swap |
| **Number Odometer (KPIs)** | Vertical digit-slot roll (`260ms`) on BOQ currency subtotals, approved item counts, and in-transit KPIs | Instant text update |
| **Drag Lift** | Dragging a card lifts `scale(1.03)`, applies `--shadow-lift`, and adds velocity-coupled `±1.5deg` tilt | Solid outline + `--shadow-card`, no tilt |
| **Avatar Fan-Out** | Overlapping project team avatars (`-8px` margin) smoothly fan apart (`+4px` gap, `180ms`) on hover to reveal names/roles | Static tooltip list on hover |
| **Toast Stack** | Bottom-right spring stack, max 3 visible, older toasts scale down (`0.96`, `0.92`) and peek behind; expands on hover | Static stacked list, no scale |
| **Swipe Actions** | Horizontal trackpad/pointer swipe on review tray & tracking rows reveals Approve/Dismiss actions | Always-visible quiet icon buttons |
| **Checkmark Draw** | SVG `stroke-dashoffset` draw (`240ms ease-out`) when client approves an item or team confirms a quote | Instant solid checkmark |
| **Carousel Depth** | Presentation gallery cards apply subtle parallax scale (`0.94`) & opacity (`0.7`) to adjacent slides | Flat horizontal scroll |
| **Delete / Archive Collapse** | Row/card shrinks height to `0` + fades opacity (`220ms`) before DOM removal when archived or substituted | Instant removal |

### 6.7 Information Architecture & Desktop-First Policy
- **Primary Navigation (Left Slim Rail + Top Unified Search Bar):**
  - `Cmd+K` Global Search Bar (always visible top center: Projects, Office Archive, Suppliers, Quotes)
  - `Projects` (Upcoming / Active / Completed)
  - `Library & Archive` (Firm Master Cards by Selection Group + Shared Office Archive)
  - `Suppliers` (Firm master list + quote history)
  - `Tracking` (Firm-wide cross-project In-Transit board)
  - `Inbox Triage` (Unmatched supplier replies & draft AI quotes pending review)
  - `Settings` (Admin only: Firm Profile/Branding, Users & Module Permissions, Notification Rules, Custom Groups/Tags)
- **Project Workspace Tabs:**
  - `Board / Canvas` (Dump + Zones freeform canvas / Grid / List)
  - `RFQs & Quotes` (Grouped RFQ builder, Quote inbox, Side-by-Side Supplier Comparison)
  - `Presentations` (Newest-first auto-named list, frozen link manager, admin kill-switch)
  - `BOQ` (Draft & Final version switcher, 11-column spreadsheet table, notes drawer, Excel export)
  - `Tracking` (Per-project order/ship/delivery dates & status board)
  - `Documents` (Tagged project files with version history)
  - `Project Archive` (Rejected & substituted items)
- **Mobile Policy:** Main workspace is **desktop-first (`1280px+` optimal, `1024px` minimum)**; mobile workspace is **parked for 1 month**. Public external pages (`/p/{share_token}` Client Presentation and `/supplier-rfq/{token}` Supplier Upload) MUST still use responsive CSS so clients and suppliers opening links on tablets or phones have a clean, functional experience.

---

## 7. Technical Stack Notes

### 7.1 Core Platform & Deployment
- **Framework:** **Next.js 15+ (App Router)** with **TypeScript (`strict: true`)**, React Server Components + Server Actions / Route Handlers.
- **Repository & CI/CD:** **GitHub** -> **Vercel** automatic deployments (Preview deployment per PR, Production on `main`).
- **Styling & Motion:** **Tailwind CSS v4** (mapped to CSS custom properties in Section 6.2), **Framer Motion** (shared-layout, springs, odometer, toast stack, drag lift), **Radix UI / Base UI** primitives for accessible popovers/dialogs/menus.
- **Freeform Canvas:** Custom lightweight pointer-event pan/zoom + virtualized viewport (or `@dnd-kit` + `react-zoom-pan-pinch`) optimized for 300+ product cards per project without frame drops.

### 7.2 Database, ORM & Multi-Tenant Security
- **Database:** **PostgreSQL 16** (Neon Serverless Postgres or Vercel Postgres).
- **ORM & Migrations:** **Drizzle ORM** with SQL migrations checked into Git.
- **Mandatory Row-Level Security (RLS):**
  - Every tenant table enables `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;`.
  - Policy: `CREATE POLICY tenant_isolation ON <table> USING (firm_id = current_setting('app.current_firm_id', true)::uuid);`.
  - Every authenticated request runs DB queries inside a `withTenantContext(firmId, async (tx) => ...)` helper that executes `SET LOCAL app.current_firm_id = '<firm_id>'`.
  - Public routes (`/p/{share_token}`, `/supplier-rfq/{token}`) use dedicated, narrow-privilege DB queries that resolve `firm_id` strictly from the verified token and project ONLY allowlisted columns.
  - **CI Gate:** Mandatory automated Vitest integration suite that seeds two firms (Firm A & Firm B) and verifies zero cross-tenant reads or writes across every table and API endpoint.

### 7.3 File & Media Storage (Vercel Blob)
- **Storage Provider:** **Vercel Blob**.
- **Path Namespacing:**
  - Firm branding: `firms/{firm_id}/branding/{filename}`
  - Product images: `firms/{firm_id}/cards/{card_id}/{uuid}.{ext}`
  - Quote PDFs/photos: `firms/{firm_id}/projects/{project_id}/quotes/{quote_id}/{filename}`
  - Project documents: `firms/{firm_id}/projects/{project_id}/docs/{document_id}/v{n}-{filename}`
- **Access Control:** Product images used in presentations use unguessable random-suffix Blob URLs served via `next/image` (WebP/AVIF). Sensitive project documents (`contracts`, `invoices`, `permits`) are served through an authenticated Next.js proxy route (`/api/documents/{versionId}/download`) that verifies `firm_id` + `documents.can_view` before streaming.

### 7.4 AI Pipeline (Vercel AI SDK) & Fetch Strategy
- **SDK:** **Vercel AI SDK (`ai`)** using `generateObject` with strict **Zod** schemas.
- **Extraction Contract:** Every AI extraction schema returns `{ extracted: { ...fields }, needsHumanCheck: Record<FieldName, boolean> }`. Confidence scores are **explicitly prohibited** in prompts, schemas, DB, and UI.
- **URL Capture (`PageFetcher` Interface):**
  - V1 implements `PlainHttpPageFetcher`: single on-demand `fetch()` (10s timeout, browser-like `User-Agent`, respects 5MB cap), strips scripts/styles via Cheerio/Readability, extracts JSON-LD (`@type: Product`), OpenGraph tags, and clean text. **Discards raw HTML immediately after extraction.**
  - **Blocked Fetch Fallback & ScrapingBee:** When plain HTTP fetch is blocked, the designer uploads a **screenshot of the page** into the exact same AI extractor. **ScrapingBee Business Plus ($599/month)** remains deferred behind the `PageFetcher` strategy interface `[LOCKED: OD-12]`.
- **Find Alternatives Pipeline:**
  - Step 1: Query firm's own `suppliers` + `product_cards` (vector/trigram similarity + category/material/price band filter).
  - Step 2: Invoke web search tool via Vercel AI SDK for open-web candidates `[LOCKED: OD-12]`.
  - Step 3: Normalize up to **3 candidates maximum** into `ai_alternative_candidates` (ephemeral review tray; zero writes to `product_cards` until designer accepts) `[LOCKED: OD-20]`.
- **Quote PDF/Email Extraction:** Pass email body text + PDF/image attachments directly to a multimodal vision model via Vercel AI SDK `generateObject` to produce `draft_ai_review` quote lines mapped against the project's `rfq_items` / `project_links`.

### 7.5 Email, Search, Exports & Billing Infrastructure
- **Outbound & Inbound Email:** **Resend** or **Postmark** (with inbound webhook parsing for the shared project inbox). Outbound emails include per-RFQ `Reply-To: rfq+{rfq_id}@inbound.{app_domain}` + `[PRJ-XXX]` subject-line fallback + Inbox Triage queue `[LOCKED: OD-09]`.
- **Unified Search:** PostgreSQL `tsvector` + `GIN` indexes combined with `pg_trgm` trigram similarity across `projects`, `product_cards`, `suppliers`, and `quotes`, queried via a single parallelized RPC/endpoint scoped by `firm_id`. No external search cluster needed in V1.
- **Excel Export:** **ExcelJS** running in a Node.js Route Handler generating styled `.xlsx` BOQs with currency-formatted columns, finish status pills, and strict per-currency subtotals `[LOCKED: OD-05]`, `[LOCKED: OD-15]`.
- **Rate Limiting:** **Upstash Redis** (or Vercel KV) rate limits OTP requests (max 5/hour/email), OTP verification (max 5 attempts/code), public presentation writes, and AI extraction endpoints.
- **Billing Readiness (Manual Invoicing V1):** Track `active_user_count` and `active_project_count` per firm in an internal platform summary view for manual invoicing (60 EUR/seat floor). Keep a clean `billing_plan_model` field on `firms` so Stripe Checkout/Webhooks can be wired in Phase 2 without schema surgery `[LOCKED: OD-11]`.

---

## 8. Locked Founder Decisions

All architectural, product, and workflow decisions below are **LOCKED** by the founder (Dimitris). Claude Code must implement each decision verbatim without deviation.

### 8.1 Resolved Design Decisions (`OD-01` – `OD-16`)

| ID | Topic | Affected Sections | Status | Locked Founder Decision |
| :--- | :--- | :--- | :--- | :--- |
| **OD-01** | `who_orders` Ownership & Scope | §2.4.3, §2.6.4, §3.3, §4.8 | **LOCKED** | **Anyone with module access can place the order.** No `who_orders` default on the Master Card (`product_cards`) — set **per project link (`project_links.who_orders`) only**, with no override mechanics needed. |
| **OD-02** | Newest Quote Wins vs. BOQ Price Changes | §2.4.3, §2.5.4, §2.6.4, §3.5, §4.6, §4.8 | **LOCKED** | **Do NOT auto-spawn a new draft BOQ.** When a newer confirmed quote changes an item's price, the system simply flags the affected BOQ line with an **exclamation mark (`!`)** (`price_changed_flag = true`) and sends a notification that the price changed. A human must open the line and change the price manually. |
| **OD-03** | Archived Cards & Historical Zone Links | §2.4.4, §3.3 | **LOCKED** | Show archived zone names as **grayed-out read-only labels** on the archived card. When reused in a future project, fresh zone links are created for the new project. |
| **OD-04** | Presentation Link Lifecycle & Post-Finalization Clicks | §2.6.1, §4.7, §5.6 | **LOCKED** | The presentation link **expires the moment the client submits (one-time use)**. Before finalization, the client can keep making changes, and **every change fires a notification to the team** so they can coordinate. After finalization, **the link is dead** — no further clicks possible. |
| **OD-05** | Multi-Currency BOQ Rollups & Firm Default Currency | §2.2.1, §2.6.4, §3.5, §4.8, §7.5 | **LOCKED** | **Strict per-currency subtotals only** (e.g., separate EUR total and USD total) — **no indicative FX grand total**. Firm admin sets a default currency in admin settings (**any worldwide ISO 4217 currency**), which applies to all prices by default and can be overridden per line. |
| **OD-06** | Client Pricing Formula Inheritance (Master vs. Project Link) | §2.4.2, §2.4.3, §3.5 | **LOCKED** | `product_cards` holds master default prices/formula; `project_links` copies them at link time (frozen snapshot) so project-specific markups or custom price locks (`is_custom_price = true`) never mutate the master card or other projects. Frozen Presentations never recalculate retroactively. |
| **OD-07** | Explicit New Phase Past `completed` | §2.3.1, §3.2 | **LOCKED** | Always a **brand-new project**. It carries a reference/pointer to the parent project (a **"Related Projects" list** on each project) — **no data sharing, no hierarchy**, strictly a link for traceability. |
| **OD-08** | Project Team Assignment vs. Module Permissions | §2.3.2, §5.5 | **LOCKED** | Project team assignments (`design_lead`, `procurement_controller`, `presenter`) drive **default notification recipients**, "My Projects" filtering, and ownership badges, while all non-revoked firm users with the relevant module permission can access firm projects. |
| **OD-09** | Shared Project Inbox & Inbound RFQ Matching | §2.5.5, §4.6, §7.5 | **LOCKED** | Use **per-RFQ Reply-To token** (`rfq+{rfq_id}@inbound.{app_domain}`) + **`[PRJ-XXX]` subject-line fallback** + **Inbox Triage queue** for unmatched supplier replies. |
| **OD-10** | Card Duplication Lineage & Scope | §2.4.2, §3.3 | **LOCKED** | Card duplication creates a new revision linked back to `source_card_id`, **inherits zone links and supplier**, and starts with a **clean comment thread**. Inside a project it inherits that project's zone links; from the firm library it duplicates without zone links. |
| **OD-11** | Pricing Model & Manual Invoicing (V1) | §1.3, §2.2.1, §7.5 | **LOCKED** | 60 EUR/seat minimum floor; manual invoicing in V1. Track `active_user_count` and `active_project_count` in DB with no hard in-app seat block during V1; Stripe integration deferred to Phase 2. |
| **OD-12** | Blocked Plain Fetches & AI Alternatives Open-Web Search | §1.3, §4.2, §4.4, §7.4 | **LOCKED** | Start with plain HTTP fetches. When a site blocks plain fetch, the fallback is **uploading a screenshot of the page**, which runs through the exact same AI extractor. **ScrapingBee ($599/mo) remains deferred** behind the `PageFetcher` interface. |
| **OD-13** | Supplier RFQ Upload Link TTL & Editability | §2.5.1, §4.6, §5.6 | **LOCKED** | 30-day token TTL; supplier can edit/resubmit until a firm user confirms the draft quote (or RFQ is closed); max 25MB PDF/image attachment. |
| **OD-14** | Client & Designer Comments Visibility Everywhere | §2.4.2, §2.4.5 | **LOCKED** | Both **designer comments** (free text) and **client comments** (chronological with timestamps from any presentation/link) live on every card and are **visible everywhere the card appears** (project board, BOQ, project library, firm library), badged with originating project/presentation context. |
| **OD-15** | BOQ Excel Export Layout | §4.8, §7.5 | **LOCKED** | Single styled `.xlsx` primary sheet via ExcelJS with firm header, all 11 BOQ columns, finish-status color fills, and strict per-currency subtotals. |
| **OD-16** | Deletion Semantics & Tenant Offboarding | §2.6.7, §5.2 | **LOCKED** | Rejected cards archive (never hard-deleted), suppliers soft-delete, documents retain full version history. Hard-delete restricted to unlinked junk drafts (<24h) and admin-run CLI purge for GDPR firm offboarding. |

### 8.2 Additional Locked Founder Decisions (`OD-17` – `OD-21` & Core Invariants)

| ID | Topic | Affected Sections | Status | Locked Founder Decision |
| :--- | :--- | :--- | :--- | :--- |
| **OD-17** | Single-Device Enforcement & Anti-Sharing Login Control | §2.2.4, §4.1, §5.1 | **CHANGED 25 Dec 2026** (see §2.2.4) | **6-digit code to company email per user** — each person must have their own email (**no shared credentials**; billing/anti-sharing control). **One account logged in on one machine only:** a second login attempt from another device is **silently blocked**, and the **founder (platform admin) receives an email alert** containing firm name, user, and both locations; only the founder decides whether to allow it. |
| **OD-18** | Card Activity Log Granularity | §2.4.6, §4.2 | **LOCKED** | The activity log on every card records **every view AND every action that changed something** (viewable per-project or firm-wide). |
| **OD-19** | Custom Document Tags & Selection Groups Scope | §2.3.4, §2.6.6 | **LOCKED** | Custom document tags and custom selection groups are **firm-only forever** — **no platform-wide suggestions** or cross-firm sharing. |
| **OD-20** | AI Alternatives Shortlist Cap | §2.6.8, §4.4, §7.4 | **LOCKED** | The AI "Find Alternatives" review tray shortlist is strictly **capped at 3 results** (searching the firm's supplier master list first, then open web; nothing saved until accepted). |
| **OD-21** | Presentation Link Expiry Granularity | §2.6.1, §4.7, §5.6 | **LOCKED** | Every client presentation link has an explicit **expiry date specified in days and hours** (`expires_at`), in addition to expiring immediately upon client submission / finalization (`OD-04`) or admin kill-switch. |

#### Reaffirmed Core Invariants (Locked — Zero Deviation)
- **Master Card Linking:** Zettelkasten-style — one master card, multiple project links, no copies. Frozen snapshots at link time. Silent updates on master edits.
- **Quantity:** Lives per `project_links` row only — never on the Master Card (`product_cards`).
- **Supplier:** Firm-level master list only, one contact person per supplier, soft delete (preserves full quote history).
- **Documents:** Project-only (one project), 16 predetermined tags plus firm-custom tags, full version history kept.
- **BOQ Notes:** Free text per line with timestamp and author.
- **Selection Groups:** 10 predefined base groups plus firm-custom additions, one group per card, can span multiple zones; client can approve none or several per group; rejection is explicit per item (approving one never auto-rejects others).
- **Currency:** Per BOQ line, can differ within one project (e.g., USD and EUR lines in the same project).
