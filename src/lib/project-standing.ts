import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { schema, withTenantContext } from "@/db";
import type { Permissions } from "./access";
import { standingOf } from "./item-standing";
import { LIVE_LINK } from "./project-archive";

type Tx = Parameters<Parameters<typeof withTenantContext>[1]>[0];

export type Stage = { key: "products" | "quotes" | "client" | "orders" | "delivery"; label: string; href: string; count: number; headline: string; detail: string; tone: "quiet" | "waiting" | "act" | "done" };
export type Standing = { stages: Stage[]; next: { text: string; href: string; action: string } | null };

const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

/**
 * Where a project stands, in the five steps a product goes through (founder, 28 Dec 2026, "Five steps with counts"):
 * Products, Quotes, Client, Orders, Delivery. Each step counts the products of the List, the ones that stand in an
 * area, exactly as the List's own columns read, and a click opens the List narrowed to them. Under the steps, the one
 * thing that waits for the studio first.
 */
export async function projectStanding(tx: Tx, p: { id: string; status: "upcoming" | "active" | "completed" }, perms: Permissions): Promise<Standing> {
  if (!perms.capture.canView) return { stages: [], next: null };
  const base = `/app/projects/${p.id}`, list = `${base}/board?view=list`;
  const L = schema.projectLinks, Z = schema.projectLinkZones;
  const live = and(eq(L.projectId, p.id), inArray(L.linkStatus, [...LIVE_LINK]));
  const links = await tx.select({
    id: L.id, order: L.orderDate, lead: L.leadTimeDays, delivery: L.deliveryDate,
  }).from(L).where(live);
  const placed = new Set(links.length ? (await tx.selectDistinct({ id: Z.projectLinkId }).from(Z).where(inArray(Z.projectLinkId, links.map((l) => l.id)))).map((r) => r.id) : []);
  const inList = links.filter((l) => placed.has(l.id));
  const loose = links.length - inList.length;
  const st = await standingOf(tx, p.id, inList.map((l) => l.id), { seeCost: false });
  const all = inList.map((l) => ({ ...l, s: st.get(l.id) })).filter((x) => x.s);
  const total = all.length;
  const open = p.status !== "completed";
  const today = new Date().toISOString().slice(0, 10);
  const plus = (iso: string, d: number) => { const x = new Date(`${iso}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };

  const q = (k: string) => all.filter((x) => x.s!.quote.state === k).length;
  const review = all.filter((x) => x.s!.waiting).length;
  const client = (k: "sent" | "yes" | "no" | "changes" | "none") => all.filter((x) => {
    const said = x.s!.client?.answer ?? null;
    return (x.s!.withClient ? "sent" : said === "yes" ? "yes" : said === "no" ? "no" : said ? "changes" : "none") === k;
  }).length;
  const ordered = all.filter((x) => x.s!.tracking !== "not_ordered");
  const ready = all.filter((x) => x.s!.tracking === "not_ordered" && x.s!.approved).length;
  const delivered = ordered.filter((x) => x.s!.tracking === "delivered").length;
  const late = ordered.filter((x) => { const on = x.delivery ?? (x.order && x.lead ? plus(x.order, x.lead) : null); return !!on && x.s!.tracking !== "delivered" && on < today; }).length;
  const issue = ordered.filter((x) => x.s!.tracking === "issue").length;
  const gone = q("unavailable");

  const stages: Stage[] = [
    {
      key: "products", label: "Products", href: `${base}/board`, count: total,
      headline: total ? n(total, "product", "products") : "None yet",
      detail: !links.length ? "Drop pictures or links on the board" : loose ? `${loose} outside the areas, not in the list` : "All in areas",
      tone: !total ? "waiting" : "quiet",
    },
    {
      key: "quotes", label: "Quotations", count: review || q("asked") || q("received"),
      href: review ? `${base}/quotes` : gone ? `${list}&show=quote:unavailable` : q("asked") ? `${list}&show=quote:asked` : q("none") ? `${list}&show=quote:none` : `${list}&show=quote:received`,
      headline: review ? `${review} to review` : gone ? `${gone} not available` : q("asked") ? `${q("asked")} pending` : q("received") ? `${q("received")} received` : "None asked yet",
      detail: [review && gone ? `${gone} not available` : null, q("received") ? `${q("received")} received` : null, q("asked") ? `${q("asked")} pending` : null, q("none") ? `${q("none")} not requested` : null].filter(Boolean).join(", ") || "Ask suppliers for prices",
      tone: review ? "waiting" : gone ? "act" : q("asked") ? "waiting" : total && q("received") + q("unneeded") === total ? "done" : "quiet",
    },
    {
      key: "client", label: "Client", count: client("sent") || client("yes"),
      href: client("no") + client("changes") ? `${list}&show=client:no,changes` : client("sent") ? `${list}&show=client:sent` : client("yes") ? `${list}&show=client:yes` : `${list}&show=client:none`,
      headline: client("no") + client("changes") ? `${client("no") + client("changes")} need a second look` : client("sent") ? `${client("sent")} approval pending` : client("yes") ? `${client("yes")} approved` : "Not shown yet",
      detail: [client("yes") ? `${client("yes")} approved` : null, client("sent") ? `${client("sent")} pending` : null, client("no") ? `${client("no")} rejected` : null, client("none") ? `${client("none")} not seen` : null].filter(Boolean).join(", ") || "Show products to the client",
      tone: client("no") + client("changes") ? "act" : client("sent") ? "waiting" : total && client("yes") === total ? "done" : "quiet",
    },
    {
      key: "orders", label: "Orders", count: ready || ordered.length,
      href: ready ? `${list}&show=ostatus:ready` : ordered.length ? `${list}&show=ostatus:ordered` : `${list}&show=ostatus:none,not_ordered`,
      headline: ready ? `${ready} ready to order` : ordered.length ? `${ordered.length} of ${total} ordered` : "Nothing ordered yet",
      detail: ordered.length && ready ? `${ordered.length} of ${total} ordered` : ordered.length === total && total ? "Every product is ordered" : "Mark products ready, then order",
      tone: ready ? "waiting" : total && ordered.length === total ? "done" : "quiet",
    },
    {
      key: "delivery", label: "Delivery", count: late || delivered,
      href: late ? `${list}&show=late` : issue ? `${list}&show=dstatus:issue` : delivered ? `${list}&show=dstatus:delivered` : `${list}&show=ostatus:ordered`,
      headline: late ? `${n(late, "delivery", "deliveries")} late` : issue ? `${issue} with an issue` : ordered.length ? `${delivered} of ${ordered.length} delivered` : "Nothing on its way",
      detail: late && ordered.length ? `${delivered} of ${ordered.length} delivered` : ordered.length && delivered === ordered.length ? "Everything ordered has arrived" : "Follows the orders",
      tone: late || issue ? "act" : ordered.length && delivered === ordered.length ? "done" : ordered.length ? "waiting" : "quiet",
    },
  ];

  // The one thing that waits for the studio first.
  const steps: Array<{ text: string; href: string; action: string }> = [];
  if (!links.length && perms.capture.canCreate) steps.push({ text: "Open the board and drop in pictures, links or products from the library.", href: `${base}/board`, action: "Open the board" });
  if (late) steps.push({ text: `${n(late, "delivery is", "deliveries are")} past the estimated day.`, href: `${list}&show=late`, action: "Open the list" });
  if (review) steps.push({ text: `${n(review, "product has", "products have")} a quotation waiting for you to accept or reject.`, href: `${base}/quotes`, action: "Open Quotations" });
  if (gone) steps.push({ text: `A supplier cannot supply ${n(gone, "product", "products")}. Choose another supplier or another product.`, href: `${list}&show=quote:unavailable`, action: "Open the list" });
  if (client("no") + client("changes")) steps.push({ text: `The client rejected or wants changes on ${n(client("no") + client("changes"), "product", "products")}.`, href: `${list}&show=client:no,changes`, action: "Open the list" });
  const yesOpen = all.filter((x) => x.s!.client?.answer === "yes" && !x.s!.withClient && !x.s!.approved && x.s!.tracking === "not_ordered").length;
  if (yesOpen) steps.push({ text: `The client approved ${n(yesOpen, "product", "products")}. Mark ${yesOpen === 1 ? "it" : "them"} ready to order.`, href: `${list}&show=client:yes`, action: "Open the list" });
  if (ready) steps.push({ text: `${n(ready, "product is", "products are")} ready to order.`, href: `${list}&show=ostatus:ready`, action: "Open the list" });
  if (total && ordered.length === total && delivered === total) steps.push({ text: "Everything is delivered. Mark the project completed when you are ready.", href: base, action: "" });
  return { stages, next: open && steps.length ? steps[0] : null };
}
