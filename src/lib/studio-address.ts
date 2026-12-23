import { slugOf } from "./share-key";

/** A studio's own address is made from its name: "Atelier Όμικρον" becomes "atelier-omikron". At most 40 characters. */
export const ADDRESS_MAX = 40;
export function addressOf(name: string): string {
  const words = slugOf(name.replace(/&/g, " and "));
  return (words.length <= ADDRESS_MAX ? words : words.slice(0, ADDRESS_MAX).replace(/-[^-]*$/, "") || words.slice(0, ADDRESS_MAX)).replace(/^-+|-+$/g, "");
}

/** The currency a new studio most likely prices in, from where its browser says it is. Changed any time in Settings. */
const BY_REGION: Record<string, string> = {
  GB: "GBP", US: "USD", CH: "CHF", AE: "AED", SA: "SAR", QA: "QAR", CA: "CAD", AU: "AUD", NZ: "NZD", SE: "SEK", NO: "NOK", DK: "DKK",
  PL: "PLN", CZ: "CZK", HU: "HUF", RO: "RON", TR: "TRY", IL: "ILS", IN: "INR", SG: "SGD", HK: "HKD", JP: "JPY", ZA: "ZAR", MX: "MXN", BR: "BRL",
};
export function currencyOfLocale(locale: string | undefined): string {
  try { return BY_REGION[new Intl.Locale(locale ?? "").maximize().region ?? ""] ?? "EUR"; } catch { return "EUR"; }
}
