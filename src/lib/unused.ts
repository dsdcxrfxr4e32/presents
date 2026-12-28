import "server-only";
import { and, eq, gt, sql } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/**
 * Products nobody has used for two months (founder, 27 Dec 2026: "the section somewhere inside library with items that
 * have not been used at all for the last, let's say, two months, and ask for the admin"). Only the studio's admin sees them.
 *
 * Unused: in the library, on no project today, and added, taken off its last project and kept by the admin all more than
 * two months ago. A product that was ever shown to a client, quoted or put on a list of agreed products is never offered, so past
 * projects keep their record.
 */
export const UNUSED_MONTHS = 2;
export const UNUSED_EVENT = "library.unused";

const c = schema.productCards;
/** The day the two months count from. */
export const idleSince = sql<Date>`greatest(${c.createdAt}, coalesce(${c.offProjectAt}, ${c.createdAt}), coalesce(${c.keptAt}, ${c.createdAt}))`;

const tied = (table: string, column: string) => sql`not exists (select 1 from ${sql.raw(table)} t where t.${sql.raw(column)} = ${c.id})`;

/** Nothing in the studio's past or present points at the product: no project, client link, quote or list of agreed products. */
export const neverUsedWhere = () => and(
  tied("project_links", "product_card_id"),
  tied("presentation_items", "product_card_id"),
  tied("card_client_comments", "product_card_id"),
  tied("rfq_items", "product_card_id"),
  tied("quote_lines", "product_card_id"),
  tied("boq_lines", "product_card_id"),
  tied("ai_alternative_trays", "source_card_id"),
  tied("ai_alternative_candidates", "accepted_card_id"),
  tied("product_cards", "source_card_id"),
  tied("product_cards", "alternative_of_card_id"),
);

export const unusedWhere = () => and(
  eq(c.status, "active"),
  sql`${idleSince} < now() - interval '${sql.raw(String(UNUSED_MONTHS))} months'`,
  neverUsedWhere(),
);

export async function countUnused(tx: Tx) {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(c).where(unusedWhere());
  return row?.n ?? 0;
}

export async function listUnused(tx: Tx) {
  return tx.select({
    id: c.id, title: c.title, brand: c.brand, imageUrl: c.primaryImageBlobUrl, supplierName: schema.suppliers.name,
    createdAt: c.createdAt, offProjectAt: c.offProjectAt, keptAt: c.keptAt, since: idleSince,
  }).from(c).leftJoin(schema.suppliers, eq(schema.suppliers.id, c.supplierId))
    .where(unusedWhere()).orderBy(idleSince).limit(300);
}

/**
 * Tells the admin through the bell, once every two months, how many products wait. It runs when the admin opens the app,
 * so nothing has to wake the database on a timer.
 */
export async function remindUnused(tx: Tx, a: { firmId: string; userId: string }) {
  const n = schema.notifications;
  const [last] = await tx.select({ id: n.id }).from(n)
    .where(and(eq(n.recipientUserId, a.userId), eq(n.eventKey, UNUSED_EVENT),
      gt(n.createdAt, sql`now() - interval '${sql.raw(String(UNUSED_MONTHS))} months'`))).limit(1);
  if (last) return;
  const waiting = await countUnused(tx);
  if (!waiting) return;
  await tx.insert(n).values({
    firmId: a.firmId, recipientUserId: a.userId, eventKey: UNUSED_EVENT,
    title: waiting === 1 ? "1 product has not been used for two months" : `${waiting} products have not been used for two months`,
    body: "Look through them in the Library and keep or delete each one.",
    actionUrl: "/app/library?view=unused",
  });
}
