import "server-only";
import { cookies } from "next/headers";
import { SIDE_COOKIE } from "./side-cookie";

/** Whether this person put the left panel away on this device (founder, 23 Dec 2026: the projects list can be hidden). */
export async function readSideClosed(): Promise<boolean> {
  return (await cookies()).get(SIDE_COOKIE)?.value === "closed";
}
