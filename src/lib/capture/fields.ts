/** Card fields the extractor can flag for a human check (spec 3.3.6). Shared by server and client. */
export const CHECK_FIELDS = [
  "title", "brand", "skuCode", "description", "dimensionsText", "materialsText",
  "finishSpecText", "publicPrice", "currency", "selectionGroup",
] as const;
export type CheckField = (typeof CHECK_FIELDS)[number];

/** Keys as stored in product_cards.ai_needs_check_fields: the column names (spec 2.4.2). */
export const CHECK_COLUMN: Record<CheckField, string> = {
  title: "title", brand: "brand", skuCode: "sku_code", description: "description",
  dimensionsText: "dimensions_text", materialsText: "materials_text", finishSpecText: "finish_spec_text",
  publicPrice: "public_price", currency: "currency", selectionGroup: "selection_group_id",
};

export const FIELD_LABEL: Record<CheckField, string> = {
  title: "Name", brand: "Brand", skuCode: "Product code", description: "Description",
  dimensionsText: "Dimensions", materialsText: "Materials", finishSpecText: "Finish or colour",
  publicPrice: "Retail price", currency: "Currency", selectionGroup: "Group",
};

/** Turns the stored column-keyed map back into form-field keys. */
export function checksFromColumns(stored: Record<string, boolean> | null | undefined): Partial<Record<CheckField, boolean>> {
  const out: Partial<Record<CheckField, boolean>> = {};
  for (const f of CHECK_FIELDS) if (stored?.[CHECK_COLUMN[f]]) out[f] = true;
  return out;
}

export function checksToColumns(flags: Partial<Record<CheckField, boolean>>): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const f of CHECK_FIELDS) if (flags[f]) out[CHECK_COLUMN[f]] = true;
  return out;
}
