import type { Metadata } from "next";
import { ClipWindow } from "./clip-window";

export const metadata: Metadata = { title: "Save to presents", robots: { index: false, follow: false } };

/**
 * The small window the "Save to presents" button opens from a shop's page. The page itself holds nothing: what it
 * shows arrives from the designer's browser, and every read and save checks her session on the server.
 */
export default function ClipPage() {
  return <ClipWindow />;
}
