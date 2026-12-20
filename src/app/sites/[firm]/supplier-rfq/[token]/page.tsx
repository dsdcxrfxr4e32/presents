import { notFound } from "next/navigation";

/**
 * Supplier upload page (spec 4.6 channel B, 5.6). Served at {firm}.presents.design/supplier-rfq/{token}.
 * Next step: match upload_token_hash, require the RFQ's firm slug to equal params.firm,
 * check expiry and status != closed; allow resubmission until a firm user confirms (OD-13).
 */
export default async function SupplierRfqPage({ params }: { params: Promise<{ firm: string; token: string }> }) {
  await params;
  notFound();
}
