/** Provisioned for every new firm in the onboarding transaction (spec 4.1). Nothing else is seeded. */

export const DEFAULT_SELECTION_GROUPS = [
  "Seating", "Lighting", "Tables", "Storage", "Textiles",
  "Rugs", "Art", "Accessories", "Bathroom Fixtures", "Kitchen Appliances",
] as const;

export const DEFAULT_DOCUMENT_TAGS = [
  "contract", "floor plan", "drawing", "quotation", "permit", "invoice", "specification",
  "photo", "mood board export", "presentation PDF", "client approval", "measurement sheet",
  "site photo", "material sample", "correspondence", "other",
] as const;

export const slugify = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
