import { NextResponse } from "next/server";
import { getSession, getWaiting } from "@/lib/session";

/** Whether this browser's session is open, waits for another computer, or is over (src/components/session-watch.tsx). */
export async function GET() {
  const state = (await getSession()) ? "open" : (await getWaiting()) ? "elsewhere" : "out";
  return NextResponse.json({ state }, { headers: { "Cache-Control": "no-store" } });
}
