import type { SupplierFields } from "@/lib/suppliers";

/** The supplier's details as form fields, used by "Add a supplier" and the supplier's own page. */
export function SupplierFieldset({ value }: { value?: Partial<SupplierFields> }) {
  const v = value ?? {};
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block sm:col-span-2"><span className="field-label">Company name</span>
        <input className="input" name="name" required maxLength={120} defaultValue={v.name ?? ""} placeholder="As it appears on their quotations" />
      </label>
      <label className="block"><span className="field-label">Contact person</span>
        <input className="input" name="contactName" maxLength={120} defaultValue={v.contactName ?? ""} />
      </label>
      <label className="block"><span className="field-label">Email for quotation requests</span>
        <input className="input" type="email" name="contactEmail" maxLength={160} defaultValue={v.contactEmail ?? ""} placeholder="sales@supplier.example" />
      </label>
      <label className="block"><span className="field-label">Phone</span>
        <input className="input" name="contactPhone" maxLength={40} inputMode="tel" defaultValue={v.contactPhone ?? ""} />
      </label>
      <label className="block"><span className="field-label">Website</span>
        <input className="input" name="websiteUrl" maxLength={300} defaultValue={v.websiteUrl ?? ""} placeholder="supplier.example" />
      </label>
      <label className="block sm:col-span-2"><span className="field-label">Notes for your team</span>
        <textarea className="input" name="notes" rows={3} maxLength={2000} defaultValue={v.notes ?? ""} placeholder="Trade terms, discounts, who to call for samples" />
      </label>
    </div>
  );
}
