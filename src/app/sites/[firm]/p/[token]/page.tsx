import { notFound } from "next/navigation";

/**
 * Client presentation (spec 4.7, 5.6). Served at {firm}.presents.design/p/{token}.
 * Next step: resolve the token with systemDb(), require that its firm slug equals params.firm,
 * check is_link_active, expires_at and submitted_at, then read ONLY presentations,
 * presentation_items and card_client_comments filtered by presentation_id.
 */
export default async function PresentationPage({ params }: { params: Promise<{ firm: string; token: string }> }) {
  await params;
  notFound();
}
