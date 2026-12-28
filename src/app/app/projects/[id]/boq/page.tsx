import { redirect } from "next/navigation";

/**
 * Founder, 28 Dec 2026: there is one list, the List. The separate copy that lived here is gone from every screen;
 * this address leads to the List, where the agreed products are downloaded as Excel.
 */
export default async function GoneToTheList({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/app/projects/${id}/board?view=list`);
}
