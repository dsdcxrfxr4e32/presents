import type { Metadata } from "next";
import { SidePanel } from "./side-panel";

export const metadata: Metadata = { title: "Add to presents", robots: { index: false, follow: false } };

/** What the presents button for Chrome and Edge shows on the right of a shop's page. Every read and save checks her session. */
export default function PanelPage() {
  return <SidePanel />;
}
