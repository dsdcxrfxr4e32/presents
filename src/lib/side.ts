import "server-only";
import { cookies } from "next/headers";
import { SIDE_COOKIE } from "./side-cookie";

/**
 * The left panel hides itself by default (founder, 23 Dec 2026). A person who chose to keep it open beside the page
 * has that remembered on their device.
 */
export async function readSidePinned(): Promise<boolean> {
  return (await cookies()).get(SIDE_COOKIE)?.value === "open";
}
