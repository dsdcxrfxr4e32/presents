import "server-only";
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/** One dated supplier price of a product: a supplier's quote, the price on a project's line, or a change typed by hand. */
export type PriceStep = { at: string; what: string; price: string; currency: string };

/**
 * A product's supplier price over time, newest first (founder, 27 Dec 2026: "display price evolution over time, like
 * we received this and a quote on that date ... then we used it for that project, and it used to cost this").
 * It reads what is saved anyway: supplier quotes, the price on each project's line, and the changes typed by hand
 * that `tradeChange` leaves on the product's activity.
 */
export async function priceHistory(tx: Tx, cardId: string, currency: string): Promise<PriceStep[]> {
  const quotes = await tx.select({
    at: schema.quotes.quoteDate, made: schema.quoteLines.createdAt, supplier: schema.suppliers.name,
    price: schema.quoteLines.unitTradePrice, currency: schema.quoteLines.currency,
  }).from(schema.quoteLines)
    .innerJoin(schema.quotes, eq(schema.quotes.id, schema.quoteLines.quoteId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.quotes.supplierId))
    .where(and(eq(schema.quoteLines.productCardId, cardId), ne(schema.quotes.status, "rejected")));
  const used = await tx.select({
    at: schema.projectLinks.linkedAt, project: schema.projects.name,
    price: schema.projectLinks.snapshotTradePrice, currency: schema.projectLinks.currency,
  }).from(schema.projectLinks)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.projectLinks.projectId))
    .where(and(eq(schema.projectLinks.productCardId, cardId), isNotNull(schema.projectLinks.snapshotTradePrice)));
  const typed = await tx.select({ at: schema.cardActivityLogs.createdAt, meta: schema.cardActivityLogs.metadata })
    .from(schema.cardActivityLogs)
    .where(and(eq(schema.cardActivityLogs.productCardId, cardId), sql`${schema.cardActivityLogs.metadata} ? 'tradePrice'`));
  const steps: (PriceStep & { order: number })[] = [
    ...quotes.map((q) => ({ at: q.at, what: `Quotation from ${q.supplier}`, price: q.price, currency: q.currency, order: q.made.getTime() })),
    ...used.map((u) => ({ at: u.at.toISOString().slice(0, 10), what: `Used in ${u.project}`, price: u.price!, currency: u.currency, order: u.at.getTime() })),
    ...typed.flatMap((t) => {
      const to = (t.meta.tradePrice as { to?: string | null } | null)?.to;
      return to ? [{ at: t.at.toISOString().slice(0, 10), what: "Typed by hand", price: to, currency, order: t.at.getTime() }] : [];
    }),
  ];
  return steps.sort((a, b) => b.at.localeCompare(a.at) || b.order - a.order).map(({ at, what, price, currency: c }) => ({ at, what, price, currency: c }));
}

/** What a hand change of the supplier price leaves on the product's activity, so the price history can show it. */
export const tradeChange = (from: string | null, to: string | null) => (Number(from ?? NaN) === Number(to ?? NaN) ? {} : { tradePrice: { from, to } });
