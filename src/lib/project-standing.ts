import "server-only";
import { LATER_STEPS } from "@/lib/features";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import type { Permissions } from "./access";
import { currentBoq } from "./boq";
import { LIVE_LINK } from "./project-archive";
import { isLate, trackedProducts, utcToday, type Tracking } from "./tracking";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

export type Stage = { key: "products" | "presentations" | "quotes" | "boq" | "tracking"; label: string; href: string; headline: string; detail: string; tone: "quiet" | "waiting" | "act" | "done" };
export type Standing = { stages: Stage[]; next: { text: string; href: string; action: string } | null };

const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

/**
 * Where a project stands, stage by stage, and the one step that moves it forward. The Overview shows it so each part
 * of the project leads to the next: products, the client's answers, suppliers' prices, the BOQ, then the orders.
 * Each stage only reads what the person may view.
 */
export async function projectStanding(tx: Tx, p: { id: string; status: "upcoming" | "active" | "completed" }, perms: Permissions): Promise<Standing> {
  const base = `/app/projects/${p.id}`;
  const L = schema.projectLinks;
  const stages: Stage[] = [];
  const steps: Array<{ rank: number; text: string; href: string; action: string }> = [];
  const open = p.status !== "completed";

  let products = 0;
  if (perms.capture.canView) {
    const [{ k }] = await tx.select({ k: count() }).from(L).where(and(eq(L.projectId, p.id), inArray(L.linkStatus, [...LIVE_LINK])));
    products = k;
    const [{ k: unplaced }] = await tx.select({ k: count() }).from(L)
      .leftJoin(schema.projectLinkZones, eq(schema.projectLinkZones.projectLinkId, L.id))
      .where(and(eq(L.projectId, p.id), inArray(L.linkStatus, [...LIVE_LINK]), isNull(schema.projectLinkZones.id)));
    stages.push({
      key: "products", label: "Products", href: `${base}/board`, headline: products ? n(products, "product", "products") : "None yet",
      detail: !products ? "Drop pictures or links on the board" : unplaced ? `${unplaced} not in an area yet` : "All placed in areas",
      tone: !products ? "act" : unplaced ? "waiting" : "done",
    });
    if (!products && open && perms.capture.canCreate) steps.push({ rank: 10, text: "Open the board and drop in pictures, links or products from the library.", href: `${base}/board`, action: "Open the board" });
  }

  let presented = 0;
  if (perms.presentations.canView) {
    const t = schema.presentations, it = schema.presentationItems;
    const rows = await tx.select({ id: t.id, live: sql<boolean>`${t.isLinkActive} and ${t.expiresAt} > now() and ${t.submittedAt} is null and not ${t.isLockedBySubmission}` })
      .from(t).where(eq(t.projectId, p.id));
    presented = rows.length;
    const liveIds = rows.filter((r) => r.live).map((r) => r.id);
    const tally = rows.length ? await tx.select({ d: it.clientDecision, k: count() }).from(it)
      .where(inArray(it.presentationId, rows.map((r) => r.id))).groupBy(it.clientDecision) : [];
    const [{ k: pending }] = liveIds.length ? await tx.select({ k: count() }).from(it)
      .where(and(inArray(it.presentationId, liveIds), eq(it.clientDecision, "pending"), isNull(it.clientRemark))) : [{ k: 0 }];
    const of = (d: string) => tally.find((x) => x.d === d)?.k ?? 0;
    stages.push({
      key: "presentations", label: "Client", href: `${base}/presentations`,
      headline: !rows.length ? "Not presented yet" : pending ? `Waiting on ${n(pending, "answer", "answers")}` : `${of("approved")} yes`,
      detail: !rows.length ? "Show the client any products and collect their answers" : `${of("approved")} yes · ${of("rejected")} no · ${n(liveIds.length, "link", "links")} open`,
      tone: !rows.length ? (products ? "act" : "quiet") : pending ? "waiting" : "done",
    });
    // A yes is a flag: the product waits for the studio to approve it (founder, 22 Dec 2026).
    if (open && perms.capture.canView) {
      const F = schema.itemFlags;
      const flags = await tx.select({ linkId: F.projectLinkId, kind: F.kind }).from(F).innerJoin(L, eq(L.id, F.projectLinkId))
        .where(and(eq(F.projectId, p.id), inArray(L.linkStatus, ["dump", "active"]))).orderBy(desc(F.createdAt), desc(F.id));
      const newest = new Map<string, string>();
      for (const f of flags) if (!newest.has(f.linkId)) newest.set(f.linkId, f.kind);
      const yes = [...newest.values()].filter((k) => k === "client_yes").length;
      const cheaper = [...newest.values()].filter((k) => k === "client_cheaper").length, price = [...newest.values()].filter((k) => k === "client_price").length;
      // One line for everything the client said that still waits for the studio, the yes first.
      const said = [
        yes ? `said yes to ${n(yes, "product", "products")}` : null,
        cheaper ? `asked for something similar but cheaper for ${n(cheaper, "product", "products")}` : null,
        price ? `likes ${n(price, "product", "products")} but is unsure about the price` : null,
      ].filter(Boolean) as string[];
      if (said.length) {
        const what = said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}` : said[0];
        const then = yes ? ` Approve ${yes === 1 ? "the yes" : "the ones with a yes"} to put ${yes === 1 ? "it" : "them"} on the final list.` : "";
        steps.push({ rank: 25, text: said.length === 1 && yes ? `The client said yes to ${n(yes, "product", "products")}. Approve ${yes === 1 ? "it" : "them"} to put ${yes === 1 ? "it" : "them"} on the final list.` : `The client ${what}.${then}`, href: `${base}/board`, action: "Open the board" });
      }
    }
    if (!rows.length && products && open && perms.presentations.canCreate) {
      steps.push({ rank: 40, text: "Nothing has gone to the client yet. Choose the products to present, with their prices.", href: `${base}/presentations/new`, action: "New presentation" });
    }
  }

  const boq = perms.boq.canView ? await currentBoq(tx, p.id) : null;
  const boqLines = boq ? await tx.select({ linkId: schema.boqLines.projectLinkId, quoteId: schema.boqLines.quoteId, flag: schema.boqLines.priceChangedFlag })
    .from(schema.boqLines).where(eq(schema.boqLines.boqId, boq.id)) : [];

  if (perms.quotes.canView || perms.rfq.canView) {
    const [{ k: toReview }] = await tx.select({ k: count() }).from(schema.quotes).where(and(eq(schema.quotes.projectId, p.id), eq(schema.quotes.status, "draft_ai_review")));
    const [{ k: confirmed }] = await tx.select({ k: count() }).from(schema.quotes).where(and(eq(schema.quotes.projectId, p.id), eq(schema.quotes.status, "confirmed")));
    const [{ k: waiting }] = await tx.select({ k: count() }).from(schema.rfqs).where(and(eq(schema.rfqs.projectId, p.id), inArray(schema.rfqs.status, ["draft", "sent"])));
    const unquoted = boqLines.filter((l) => !l.quoteId).length;
    stages.push({
      key: "quotes", label: "Suppliers", href: `${base}/quotes`,
      headline: toReview ? `${n(toReview, "quote", "quotes")} to review` : waiting ? `Waiting on ${n(waiting, "supplier", "suppliers")}` : confirmed ? `${n(confirmed, "quote", "quotes")} confirmed` : "No quotes yet",
      detail: toReview ? "Check and confirm them to set the prices" : unquoted ? `${n(unquoted, "BOQ line has", "BOQ lines have")} no supplier quote` : confirmed ? "Prices on the products come from them" : "Ask suppliers for prices and lead times",
      tone: toReview ? "act" : waiting ? "waiting" : confirmed && !unquoted ? "done" : "quiet",
    });
    if (toReview) steps.push({ rank: 20, text: `${n(toReview, "quote is", "quotes are")} waiting for your review. Confirming puts the prices on the products.`, href: `${base}/quotes`, action: "Review quotes" });
    if (unquoted && !waiting && !toReview && p.status === "active" && perms.rfq.canCreate) {
      steps.push({ rank: 50, text: `${n(unquoted, "product on the BOQ has", "products on the BOQ have")} no supplier quote yet.`, href: `${base}/quotes/new`, action: "Request quotes" });
    }
  }

  if (perms.boq.canView) {
    const flagged = boqLines.filter((l) => l.flag).length;
    stages.push({
      key: "boq", label: "BOQ", href: `${base}/boq`,
      headline: !boq ? "Not started" : `Version ${boq.versionNumber}, ${boq.status === "draft" ? "draft" : "final"}`,
      detail: !boq ? "Fills as you approve products" : flagged ? `${n(flagged, "price", "prices")} to check` : n(boqLines.length, "line", "lines"),
      tone: !boq ? "quiet" : flagged ? "act" : boq.status === "final" ? "done" : "waiting",
    });
    if (flagged) steps.push({ rank: 30, text: `A newer quote changed ${n(flagged, "price", "prices")} on the BOQ. Choose which price each line keeps.`, href: `${base}/boq`, action: "Open the BOQ" });
    if (boq?.status === "draft" && boqLines.length && !flagged && p.status === "active" && perms.boq.canApprove) {
      steps.push({ rank: 60, text: "When the draft BOQ is right, promote it to final. That closes the open client links.", href: `${base}/boq`, action: "Open the BOQ" });
    }
  }

  if (perms.tracking.canView) {
    const { rows } = await trackedProducts(tx, p.id);
    const today = utcToday();
    const late = rows.filter((r) => isLate(r.status as Tracking, r.deliveryDate, today)).length;
    const waiting = rows.filter((r) => r.status === "not_ordered" && r.whoOrders === "firm").length;
    const delivered = rows.filter((r) => r.status === "delivered").length;
    stages.push({
      key: "tracking", label: "Orders", href: `${base}/tracking`,
      headline: !rows.length ? "Nothing to order yet" : late ? `${n(late, "delivery", "deliveries")} past the date` : `${delivered} of ${rows.length} delivered`,
      detail: !rows.length ? "Approved products appear here" : waiting ? `${waiting} not ordered yet` : "Every order is placed",
      tone: !rows.length ? "quiet" : late ? "act" : delivered === rows.length ? "done" : "waiting",
    });
    if (late) steps.push({ rank: 15, text: `${n(late, "delivery is", "deliveries are")} past the expected date.`, href: `${base}/tracking`, action: "Open tracking" });
    if (waiting && p.status === "active" && perms.tracking.canEdit) {
      steps.push({ rank: 70, text: `${n(waiting, "approved product is", "approved products are")} not ordered yet. Each one can be ordered by itself.`, href: `${base}/tracking`, action: "Open tracking" });
    }
    if (rows.length && delivered === rows.length && p.status === "active") {
      steps.push({ rank: 80, text: "Everything is delivered. Mark the project completed when you are ready.", href: base, action: "" });
    }
  }
  // Her order of work: research, then suppliers' prices, then the client chooses with prices in front of them.
  const ORDER = ["products", "quotes", "presentations", "boq", "tracking"];
  stages.sort((x, y) => ORDER.indexOf(x.key) - ORDER.indexOf(y.key));
  if (products && !presented && p.status === "active" && perms.rfq.canCreate && !stages.some((x) => x.key === "quotes" && x.tone !== "quiet")) {
    steps.push({ rank: 35, text: "Ask suppliers for prices, lead times and finishes, so the client chooses with real numbers.", href: `${base}/quotes/new`, action: "Request quotes" });
  }

  steps.sort((a, b) => a.rank - b.rank);
  // While the later steps wait (see LATER_STEPS), the project's page names only the three a studio uses first.
  if (!LATER_STEPS) {
    const shown = stages.filter((x) => x.key !== "quotes" && x.key !== "tracking").map((x) => (x.key === "boq" ? { ...x, label: "Final list" } : x));
    const first = open ? steps.find((x) => !/\/(quotes|tracking)(\/|$)/.test(x.href)) : undefined;
    return { stages: shown, next: first ?? null };
  }
  return { stages, next: open && steps.length ? steps[0] : null };
}
