import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, withTenantContext } from "@/db";
import { safeActionUrl } from "@/lib/notifications";
import { getSession, signInPath } from "@/lib/session";

/**
 * Opens a notification: marks it read and goes to what it is about. The list links here with plain anchors, so
 * nothing is marked read by prefetching. Only the person it was sent to can open it.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSession();
  const to = (path: string) => NextResponse.redirect(new URL(path, req.url), 303);
  if (!s) return to(await signInPath());
  if (!z.string().uuid().safeParse(id).success) return to("/app/notifications");
  const n = schema.notifications;
  const url = await withTenantContext(s.firm.id, async (tx) => {
    const [row] = await tx.select({ url: n.actionUrl }).from(n).where(and(eq(n.id, id), eq(n.recipientUserId, s.user.id))).limit(1);
    if (!row) return null;
    await tx.update(n).set({ readAt: new Date() }).where(and(eq(n.id, id), isNull(n.readAt)));
    return row.url;
  });
  return to(url ? safeActionUrl(url) : "/app/notifications");
}
