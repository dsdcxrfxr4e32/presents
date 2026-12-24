/**
 * Prices are numeric(14,2) strings end to end ("1234.50"). Math runs in integer cents so the
 * client-price formulas of spec 3.5.4 round exactly like round(x, 2).
 */

export const FORMULAS = ["trade_plus_pct", "trade_plus_fixed", "public_minus_pct", "custom"] as const;
export type Formula = (typeof FORMULAS)[number];

export const FORMULA_LABEL: Record<Formula, string> = {
  trade_plus_pct: "Supplier price plus a markup %",
  trade_plus_fixed: "Supplier price plus a fixed amount",
  public_minus_pct: "Retail price minus a discount %",
  custom: "Type the client price myself",
};

const toCents = (v: string | null | undefined) => (v == null || v === "" ? null : Math.round(Number(v) * 100));
const fromCents = (c: number) => (c / 100).toFixed(2);

/**
 * Reads a price as people type it: "1.234,50", "1,234.50", "1234,5", "€ 2 490". Returns "1234.50", or
 * null when empty. Throws on text that isn't a price.
 */
export function parseMoney(raw: string): string | null {
  const s = raw.replace(/[\s\u00a0€$£]|EUR|USD|GBP/gi, "");
  if (!s) return null;
  let n: string;
  const lastDot = s.lastIndexOf("."), lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    n = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    n = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  } else {
    n = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s;
  }
  if (!/^\d+(\.\d+)?$/.test(n)) throw new Error("not a price");
  const v = Number(n);
  if (!Number.isFinite(v) || v >= 1e12) throw new Error("not a price");
  return v.toFixed(2);
}

/** Spec 3.5.4. Returns null when the formula's base price is missing. */
export function clientPrice(formula: Formula, value: string | null, trade: string | null, pub: string | null, custom: string | null): string | null {
  if (formula === "custom") return custom;
  const v = value == null || value === "" ? null : Number(value);
  if (v == null || !Number.isFinite(v)) return null;
  const t = toCents(trade), p = toCents(pub);
  if (formula === "trade_plus_pct") return t == null ? null : fromCents(Math.round(t * (1 + v / 100) + 1e-9));
  if (formula === "trade_plus_fixed") return t == null ? null : fromCents(t + Math.round(v * 100));
  return p == null ? null : fromCents(Math.round(p * (1 - v / 100) + 1e-9));
}

export function formatMoney(amount: string | null | undefined, currency: string): string {
  if (amount == null || amount === "") return "";
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency, minimumFractionDigits: 2 }).format(Number(amount));
  } catch {
    return `${Number(amount).toFixed(2)} ${currency}`;
  }
}
