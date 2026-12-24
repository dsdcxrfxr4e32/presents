/**
 * The presents button for Chrome and Edge (founder, 24 Dec 2026; `extension/`). Its window on the right shows
 * /clip/panel, and only the button's own ids may show that page or talk to it. The first id is the copy loaded by hand
 * (the `key` in extension/manifest.json); the Chrome Web Store gives its copy another, to be added here.
 */
export const BUTTON_IDS = ["megaeooihhnfnccpmeahdgdbcdmhajfn"];
export const BUTTON_ORIGINS = BUTTON_IDS.map((id) => `chrome-extension://${id}`);
