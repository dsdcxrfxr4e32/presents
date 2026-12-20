# presents.design

FF&E procurement and client presentation platform for interior design firms. The build contract is `docs/spec.md`; its `[LOCKED: OD-XX]` decisions are final.

## Rules
- Stack: Next.js 15 App Router, TypeScript strict, Tailwind v4, Drizzle + Neon Postgres, Vercel Blob. Package manager: pnpm.
- Every tenant query runs inside `withTenantContext(firmId, tx => ...)` from `src/db/index.ts`. RLS is forced on all tenant tables (`drizzle/0001_rls.sql`).
- `systemDb()` bypasses RLS. Use it only for pre-tenant lookups: login email, onboarding, presentation/supplier token resolution, inbound email routing.
- Client links live on firm subdomains: `{firm-slug}.presents.design/p/{token}` and `/supplier-rfq/{token}`. The middleware rewrites them to `/sites/{firm}/...`; pages must check the token's firm slug equals the subdomain.
- Public presentation pages read only `presentations`, `presentation_items`, and `card_client_comments` filtered by `presentation_id` (never by card), so one client never sees another client's comments.
- Never expose supplier identity, `source_url`, `trade_price`, or `designer_comments` on public pages.
- No AI confidence scores anywhere; only per-field `needsHumanCheck` booleans.
- Design tokens are in `src/app/globals.css` (spec 6.2). Use `.num` for every price, quantity and date.

## Commands
- `pnpm dev` / `pnpm build` / `pnpm lint`
- `pnpm drizzle-kit generate` after schema changes; `pnpm drizzle-kit migrate` to apply.
