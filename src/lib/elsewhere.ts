/** The page that says this login is open on another computer (founder, 25 Dec 2026). */
export const ELSEWHERE = "/login/elsewhere";
/** Set by the middleware on every request: the address of the page being asked for. */
export const PATH_HEADER = "x-presents-path";

/** Where to go after continuing here: a page of the app and nothing else. */
export function nextPath(v: unknown): string {
  const s = typeof v === "string" ? v : "";
  return /^\/app(?=[/?]|$)/.test(s) && !/[\\\s]|\/\/|\/\.\.?(\/|$)/.test(s) && s.length < 500 ? s : "/app";
}

/** "Chrome on Windows", from what the browser says of itself; null when it says nothing we know. */
export function browserName(userAgent: string | null): string | null {
  const ua = userAgent ?? "";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\/|FxiOS/.test(ua) ? "Firefox"
    : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const on = /iPhone/.test(ua) ? "an iPhone" : /iPad/.test(ua) ? "an iPad" : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "a Mac" : /Linux|CrOS/.test(ua) ? "Linux" : null;
  return browser && on ? `${browser} on ${on}` : browser;
}
