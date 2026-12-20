import { NextResponse } from "next/server";
import { withTenantContext } from "@/db";
import { getPermissions } from "@/lib/access";
import { searchStudio } from "@/lib/search";
import { getSession } from "@/lib/session";

const PRIVATE = { "Cache-Control": "private, no-store" };

/** The command bar's search (spec 4.10). Signed-in people only, inside their own studio. */
export async function GET(req: Request) {
  const started = performance.now();
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "signed_out" }, { status: 401, headers: PRIVATE });
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  const perms = await getPermissions(s);
  const groups = q ? await withTenantContext(s.firm.id, (tx) => searchStudio(tx, perms, q)) : [];
  return NextResponse.json({ q, groups }, {
    headers: { ...PRIVATE, "Server-Timing": `search;dur=${(performance.now() - started).toFixed(1)}` },
  });
}
