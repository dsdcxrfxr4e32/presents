# presents.design

FF&E procurement and client presentation platform for interior design firms. The build contract is `docs/spec.md`; its `[LOCKED: OD-XX]` decisions are final.

## Rules
- Stack: Next.js 15 App Router, TypeScript strict, Tailwind v4, Drizzle + Neon Postgres, Vercel Blob. Package manager: pnpm.
- Every tenant query runs inside `withTenantContext(firmId, tx => ...)` from `src/db/index.ts`, which switches to the role `presents_app` that RLS applies to (`drizzle/0001_rls.sql`).
- `systemDb()` is the owner connection and is not subject to RLS. Use it only for pre-tenant lookups: login email, onboarding, presentation/supplier token resolution, inbound email routing.
- Database: Neon `presents` in Frankfurt; app functions run in `fra1`. Migrations run automatically during production builds (`package.json` build script).
- Client links live on firm subdomains: `{firm-slug}.presents.design/p/{token}` and `/supplier-rfq/{token}`. The middleware rewrites them to `/sites/{firm}/...`; pages must check the token's firm slug equals the subdomain.
- Public presentation pages read only `presentations`, `presentation_items`, and `card_client_comments` filtered by `presentation_id` (never by card), so one client never sees another client's comments.
- Never expose supplier identity, `source_url`, `trade_price`, or `designer_comments` on public pages.
- Never show a real firm or person name anywhere in the UI, emails, placeholders or sample data. Use neutral text such as "yourstudio".
- No AI confidence scores anywhere; only per-field `needsHumanCheck` booleans.
- The spec's zones are called "Areas" in the UI (founder decision, 20 Dec 2026): a project can be organised by room or by any other area, such as outdoor spaces or curtains. Keep the `zones` table and module names in code.
- Design tokens are in `src/app/globals.css` (spec 6.2). Use `.num` for every price, quantity and date.

## Commands
- `pnpm dev` / `pnpm build` / `pnpm lint`
- `pnpm db:generate` after schema changes. Production builds apply migrations; `pnpm db:migrate` applies them by hand.
