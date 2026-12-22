/**
 * The two shapes of a client link's last part. Safe to import anywhere: no database, no secrets.
 *
 *   /p/{token}           the first kind: 43 random characters. Every link made before 23 Dec 2026 is one of these
 *                        and keeps working.
 *   /{name}-{code}       the readable kind (founder, 22 Dec 2026: "studioname.presents.design/dimitris-spetses"):
 *                        the project's name in plain letters, then eight random characters, so the address reads
 *                        well and still can't be guessed.
 */

/** randomToken(32) is 43 URL-safe characters. */
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** Letters and digits that can't be mistaken for one another when read aloud or copied by hand (no 0, 1, i, l, o). */
export const CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
export const CODE_LENGTH = 8;
const NAME_MAX = 48;

/** A readable link name: plain words joined by hyphens, ending in the eight-character code. */
export const NAME_RE = new RegExp(`^[a-z0-9]+(?:-[a-z0-9]+)*-[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

export const isShareKey = (key: unknown): key is string => typeof key === "string" && key.length <= 80 && (TOKEN_RE.test(key) || NAME_RE.test(key));
export const isShareName = (key: string) => !TOKEN_RE.test(key) && NAME_RE.test(key);

/** The path a client opens on the studio's own address. */
export const sharePath = (key: string) => (isShareName(key) ? `/${key}` : `/p/${key}`);

const GREEK: Record<string, string> = {
  α: "a", β: "v", γ: "g", δ: "d", ε: "e", ζ: "z", η: "i", θ: "th", ι: "i", κ: "k", λ: "l", μ: "m", ν: "n", ξ: "x", ο: "o", π: "p",
  ρ: "r", σ: "s", ς: "s", τ: "t", υ: "y", φ: "f", χ: "ch", ψ: "ps", ω: "o",
};

/**
 * A name as it can stand in an address: "Villa Spetses, 2nd floor" becomes "villa-spetses-2nd-floor". Accents are
 * dropped, Greek is written in Latin letters, anything else that isn't a letter or digit becomes a hyphen.
 */
export function slugOf(name: string): string {
  const plain = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[α-ως]/g, (c) => GREEK[c] ?? "").replace(/ß/g, "ss").replace(/[æ]/g, "ae").replace(/[ø]/g, "o");
  const words = plain.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return words.length <= NAME_MAX ? words : words.slice(0, NAME_MAX).replace(/-[^-]*$/, "") || words.slice(0, NAME_MAX);
}
