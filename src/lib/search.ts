import "server-only";
import { and, asc, desc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { schema, type withTenantContext } from "@/db";
import type { Permissions } from "./access";
import { tagLabel } from "./document-files";
import { STATUS_LABEL, STATUS_PILL } from "./projects";
import { QUOTE_STATUS } from "./quote-labels";
import { formatDay } from "./tracking";
import { quotationNo } from "@/lib/request-name";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

/**
 * Global search (spec 4.10): projects, the product library and archive, suppliers (removed ones too), quotes and project documents,
 * inside the studio only (the caller runs this in withTenantContext) and only in the parts each person may open.
 * Every word of the query has to appear somewhere in a result, in any of its fields and in any order.
 */

export type SearchHit = { id: string; title: string; sub: string; href: string; badge?: { label: string; pill: string } };
export type SearchGroup = {
  kind: "projects" | "products" | "suppliers" | "quotes" | "documents"; label: string; hits: SearchHit[]; more?: { label: string; href: string };
};

export const SEARCH_LIMIT = 5;

/** The words of a query, lower case, without repeats: at most 5, each at most 40 characters. */
export const searchTerms = (q: string) =>
  [...new Set(q.trim().toLowerCase().split(/\s+/).filter(Boolean).map((t) => t.slice(0, 40)))].slice(0, 5);

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const anywhere = (t: string) => `%${escapeLike(t)}%`;
const startsWith = (t: string) => `${escapeLike(t)}%`;

/** Every word must match at least one of the fields. */
export function everyWord(terms: string[], fields: (like: string, word: string) => Array<SQL | undefined>) {
  return and(...terms.map((t) => or(...fields(anywhere(t), t))));
}

/** What a product is found by, here and on the library page. */
export const productFields = (like: string) => {
  const c = schema.productCards;
  return [ilike(c.title, like), ilike(c.skuCode, like), ilike(c.brand, like), ilike(c.materialsText, like), ilike(c.finishSpecText, like), ilike(c.designerComments, like)];
};

const host = (url: string | null) => {
  if (!url) return null;
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
};

export async function searchStudio(tx: Tx, perms: Permissions, q: string): Promise<SearchGroup[]> {
  const terms = searchTerms(q);
  if (!terms.length) return [];
  const whole = startsWith(terms.join(" "));
  const groups: SearchGroup[] = [];
  const take = <T,>(rows: T[]) => rows.slice(0, SEARCH_LIMIT);

  // Projects: everyone in the studio can open them (OD-08), completed ones included.
  const P = schema.projects;
  const projects = await tx.select({ id: P.id, code: P.projectCode, name: P.name, client: P.clientName, status: P.status }).from(P)
    .where(everyWord(terms, (like, word) => [ilike(P.name, like), ilike(P.projectCode, like), ilike(P.clientName, like), sql`${P.status}::text = ${word}`]))
    .orderBy(sql`(${P.projectCode} ilike ${whole}) desc`, sql`(${P.name} ilike ${whole}) desc`, desc(P.updatedAt)).limit(SEARCH_LIMIT + 1);
  if (projects.length) groups.push({
    kind: "projects", label: "Projects",
    hits: take(projects).map((p) => ({
      id: p.id, title: p.name, sub: [p.code, p.client].filter(Boolean).join(" · "), href: `/app/projects/${p.id}`,
      badge: { label: STATUS_LABEL[p.status], pill: STATUS_PILL[p.status] },
    })),
  });

  // Products, from the library and the Library Archive.
  if (perms.capture.canView) {
    const C = schema.productCards;
    const cards = await tx.select({ id: C.id, title: C.title, brand: C.brand, sku: C.skuCode, status: C.status }).from(C)
      .where(everyWord(terms, (like) => productFields(like)))
      .orderBy(sql`(${C.title} ilike ${whole}) desc`, sql`(${C.status} = 'active') desc`, desc(C.updatedAt)).limit(SEARCH_LIMIT + 1);
    if (cards.length) groups.push({
      kind: "products", label: "Products",
      hits: take(cards).map((c) => ({
        id: c.id, title: c.title, sub: [c.brand, c.sku].filter(Boolean).join(" · "), href: `/app/library/${c.id}`,
        badge: c.status === "archived" ? { label: "In the archive", pill: "pill pill-neutral" } : undefined,
      })),
      more: cards.length > SEARCH_LIMIT ? { label: "See every match in the library", href: `/app/library?q=${encodeURIComponent(q.trim())}` } : undefined,
    });
  }

  // Suppliers, including removed ones, so their quote history stays findable.
  const S = schema.suppliers;
  const suppliers = await tx.select({ id: S.id, name: S.name, contact: S.contactName, web: S.websiteUrl, deletedAt: S.deletedAt }).from(S)
    .where(everyWord(terms, (like) => [ilike(S.name, like), ilike(S.contactName, like), ilike(S.websiteUrl, like)]))
    .orderBy(sql`(${S.name} ilike ${whole}) desc`, sql`(${S.deletedAt} is null) desc`, asc(S.name)).limit(SEARCH_LIMIT + 1);
  if (suppliers.length) groups.push({
    kind: "suppliers", label: "Suppliers",
    hits: take(suppliers).map((s) => ({
      id: s.id, title: s.name, sub: [s.contact, host(s.web)].filter(Boolean).join(" · "), href: `/app/suppliers/${s.id}`,
      badge: s.deletedAt ? { label: "Archived", pill: "pill pill-neutral" } : undefined,
    })),
  });

  // Quotes: by number, supplier, project code and the finish notes on their lines.
  if (perms.quotes.canView || perms.rfq.canView) {
    const Q = schema.quotes, QL = schema.quoteLines;
    const quotes = await tx.select({
      id: Q.id, number: Q.quoteNumber, projectId: Q.projectId, status: Q.status, date: Q.quoteDate, supplier: S.name, code: P.projectCode,
    }).from(Q).innerJoin(S, eq(S.id, Q.supplierId)).innerJoin(P, eq(P.id, Q.projectId))
      .where(everyWord(terms, (like) => [
        ilike(Q.quoteNumber, like), ilike(S.name, like), ilike(P.projectCode, like),
        sql`exists (select 1 from ${QL} where ${QL.quoteId} = ${Q.id} and ${QL.finishNotes} ilike ${like})`,
      ]))
      .orderBy(sql`(${Q.quoteNumber} ilike ${whole}) desc`, desc(Q.quoteDate), desc(Q.createdAt)).limit(SEARCH_LIMIT + 1);
    if (quotes.length) groups.push({
      kind: "quotes", label: "Quotes",
      hits: take(quotes).map((x) => ({
        id: x.id, title: `Quotation ${quotationNo(x.number)}`, sub: [x.supplier, x.code, formatDay(x.date)].join(" · "), href: `/app/projects/${x.projectId}/quotes/${x.id}`,
        badge: { label: QUOTE_STATUS[x.status].label, pill: QUOTE_STATUS[x.status].pill },
      })),
    });
  }

  // Documents on the projects' lists: by title, tag, project and the file name of any version.
  if (perms.documents.canView) {
    const D = schema.documents, V = schema.documentVersions, T = schema.documentTags;
    const docs = await tx.select({ id: D.id, title: D.title, projectId: D.projectId, code: P.projectCode, tag: T.name, current: D.currentVersionNumber })
      .from(D).innerJoin(P, eq(P.id, D.projectId)).innerJoin(T, eq(T.id, D.tagId))
      .where(and(isNull(D.removedAt), everyWord(terms, (like) => [
        ilike(D.title, like), ilike(T.name, like), ilike(P.projectCode, like), ilike(P.name, like),
        sql`exists (select 1 from ${V} where ${V.documentId} = ${D.id} and ${V.filename} ilike ${like})`,
      ])))
      .orderBy(sql`(${D.title} ilike ${whole}) desc`, desc(D.updatedAt)).limit(SEARCH_LIMIT + 1);
    if (docs.length) groups.push({
      kind: "documents", label: "Documents",
      hits: take(docs).map((d) => ({
        id: d.id, title: d.title, href: `/app/projects/${d.projectId}/documents#doc-${d.id}`,
        sub: [tagLabel(d.tag), d.code, d.current > 1 ? `Version ${d.current}` : null].filter(Boolean).join(" · "),
      })),
    });
  }
  return groups;
}
