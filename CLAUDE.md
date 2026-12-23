# presents.design

FF&E procurement and client presentation platform for interior design firms. The build contract is `docs/spec.md`; its `[LOCKED: OD-XX]` decisions are final.

## Rules
- Stack: Next.js 15 App Router, TypeScript strict, Tailwind v4, Drizzle + Neon Postgres, Vercel Blob. Package manager: pnpm.
- Every tenant query runs inside `withTenantContext(firmId, tx => ...)` from `src/db/index.ts`, which switches to the role `presents_app` that RLS applies to (`drizzle/0001_rls.sql`).
- `systemDb()` is the owner connection and is not subject to RLS. Use it only for pre-tenant lookups: login email, onboarding, presentation/supplier token resolution, inbound email routing.
- One cross-studio read exists, decided by the founder on 21 Dec 2026: his Platform page (`/app/platform`, shown only when the signed-in email equals `FOUNDER_EMAIL`) reads the `platform_firm_usage` view (counts per studio only) through `readPlatformUsage()`, under the role `presents_platform`, which can read that view and nothing else. Add nothing else to that view or role without his say.
- AI features are limited per person per hour (`src/lib/ai-limits.ts`, spec 7.5): call `takeAiTurn`/`aiTurn` before every new AI request, which also records it for the usage summary.
- Database: Neon `presents` in Frankfurt; app functions run in `fra1`. Migrations run automatically during production builds (`package.json` build script).
- Client links live on firm subdomains: `{firm-slug}.presents.design/{project-name}-{8 random characters}` (the readable address the founder asked for on 22 Dec 2026; the random characters keep it private; `src/lib/share-key.ts`), the older `/p/{token}` which must keep working, and `/supplier-rfq/{token}`. The middleware rewrites them to `/sites/{firm}/...`; pages must check the token's firm slug equals the subdomain.
- Public presentation pages read only `presentations`, `presentation_items`, and `card_client_comments` filtered by `presentation_id` (never by card), so one client never sees another client's comments.
- Never expose supplier identity, `source_url`, `trade_price`, or `designer_comments` on public pages.
- Never show a real firm or person name anywhere in the UI, emails, placeholders or sample data. Use neutral text such as "yourstudio".
- No AI confidence scores anywhere; only per-field `needsHumanCheck` booleans.
- The spec's zones are called "Areas" in the UI (founder decision, 20 Dec 2026): a project can be organised by room or by any other area, such as outdoor spaces or curtains. Keep the `zones` table and module names in code.
- A studio's own Excel or CSV is read in the browser (`src/lib/sheet-read.ts`, `src/lib/sheet-map.ts`) and comes in one line at a time through `importLine` (`board/import-actions.ts`). No AI is used. A cell the sheet didn't say clearly is a field name in `project_links.check_fields` and shows as "Check" in the list; never a score.
- A pasted link always goes in. When a shop turns our reader away (`CaptureFetchError` "challenged" or "unreachable" in `src/lib/capture/fetch.ts`), the product arrives with the name its address gives and the link (`linkOnlyDraft`, and `linkOnly` on the board), and a pasted screenshot fills the rest. Never try to pass a shop's robot check or CAPTCHA.
- The "Save to presents" button (founder, 23 Dec 2026; `src/lib/clip-button.ts`, `/clip`) is a bookmark that hands the page in the designer's own browser to her presents window: the page arrives by `postMessage`, is parsed and read like a fetched page and never rendered, photos come from her browser, and nothing is saved until she presses the button in the window. `/clip` itself is public; `readClip` and `saveClip` check the session.
- The front door (founder, 23 Dec 2026): `presents.design` is one screen with two choices, sign in or start a studio (`src/app/page.tsx`). Starting a studio asks three things (studio name, your name, work email; `StartStudioForm`); the studio's address comes from its name (`src/lib/studio-address.ts`), and logo, colour, contact details and currency are set in Settings > Studio. Say "studio" everywhere, never "workspace".
- A plain click on an empty spot of the canvas asks one thing, "New product" or "New area" (founder, 23 Dec 2026; `board/add-spot.tsx`), on a project's board and on a new studio's first screen. A new area goes where she clicked; a product asked inside an area goes into it. A paste while it asks answers it, and dropping or pasting anywhere still needs no question.
- On the canvas (founder, 23 Dec 2026): every side and corner of an area resizes it; products inside an area always sit in a grid that follows the area's width, never free spots (`resolvePositions`, `gridOrder` in `src/lib/board-geometry.ts`; a placement's `canvas_x`/`canvas_y` only hold its place in line, written by `orderArea`). The zoom and the "Fit" button sit left of the view switch so the switch and the buttons keep their place in every view.
- The left panel (`src/app/app/layout.tsx`, `shell.tsx`) holds the menu and, under it, the studio's open projects, the one touched last first; a click opens the project's board. The panel hides itself by default (founder, 23 Dec 2026): it slides in over the page when the pointer reaches the left edge of the screen or the button at the top left, and slides away when the pointer leaves. Its own button keeps it open beside the page, remembered per device in the `presents_side` cookie. Never add a second side bar.
- Find Alternatives is switched off for now (founder, 23 Dec 2026; `src/lib/features.ts`): he will bring it back later as an update. Keep its code, pages and tables; add no new entry point to it while the switch is off.
- Design tokens are in `src/app/globals.css` (spec 6.2). Use `.num` for every price, quantity and date.

## Commands
- `pnpm dev` / `pnpm build` / `pnpm lint`
- `pnpm db:generate` after schema changes. Production builds apply migrations; `pnpm db:migrate` applies them by hand.
