// The window on the right. What it shows is presents.design's own page (/clip/panel); this file only hands it the shop's page
// she pressed the button on, and that page's photos. It reads a page when she asks, never by itself.
import { PRESENTS } from "./config.js";

const HTML_LIMIT = 1_200_000;
const away = document.getElementById("away");
const { id: windowId } = await chrome.windows.getCurrent();
const slot = `press-${windowId}`;

let frame, ready = false, tabId = null, waiting = null, timer;

function load() {
  frame?.remove();
  ready = false; away.hidden = true;
  frame = document.createElement("iframe");
  frame.src = `${PRESENTS}/clip/panel`;
  frame.title = "presents.design";
  document.body.append(frame);
  clearTimeout(timer);
  timer = setTimeout(() => { if (!ready) { frame.style.display = "none"; away.hidden = false; } }, 15_000);
}
const tell = (m) => { if (ready) frame.contentWindow.postMessage(m, PRESENTS); else waiting = m; };

/** Runs inside the shop's page: the page as she sees it, without its scripts and styles. */
function readPage(limit) {
  const c = document.documentElement.cloneNode(true);
  for (const x of c.querySelectorAll('script:not([type="application/ld+json"]),style,svg,iframe,link[rel="stylesheet"]')) x.remove();
  return { url: location.href, html: c.outerHTML.slice(0, limit) };
}

/** Runs inside the shop's page: one photo, fetched by her browser, which the shop already lets in. */
async function readPhoto(url) {
  try {
    const r = await fetch(url);
    const b = r.ok ? await r.blob() : null;
    if (!b || !b.type.startsWith("image/") || b.size > 15_000_000) return null;
    return await new Promise((done) => {
      const f = new FileReader();
      f.onload = () => done(f.result); f.onerror = () => done(null);
      f.readAsDataURL(b);
    });
  } catch { return null; }
}

async function run(func, args, tab) {
  const [res] = await chrome.scripting.executeScript({ target: { tabId: tab }, func, args });
  return res?.result ?? null;
}

async function take(tab) {
  tabId = tab;
  tell({ t: "taking" });
  try {
    const page = await run(readPage, [HTML_LIMIT], tab);
    if (!page) throw new Error("empty");
    tell({ t: "page", ...page });
  } catch { tell({ t: "blocked" }); }
}

async function photos(urls) {
  const from = tabId;
  await Promise.all(urls.slice(0, 8).map(async (url) => {
    let blob = null;
    try {
      const data = await run(readPhoto, [url], from);
      if (data) blob = await (await fetch(data)).blob();
    } catch { /* she has left the page; presents asks the shop for the photo itself */ }
    tell({ t: "image", url, blob });
  }));
}

addEventListener("message", async (e) => {
  if (e.origin !== PRESENTS || e.source !== frame?.contentWindow) return;
  const m = e.data ?? {};
  if (m.t === "ready") {
    ready = true;
    const next = waiting; waiting = null;
    if (next) tell(next);
  }
  if (m.t === "images" && Array.isArray(m.urls)) photos(m.urls.filter((u) => typeof u === "string"));
  // "Read this page" in the window. Chrome allows it while she stays on the same shop; anywhere else the button must be pressed.
  if (m.t === "read") {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (tab) take(tab.id);
  }
});

// She has gone to another page: the window offers to read it.
const moved = () => tell({ t: "moved" });
chrome.tabs.onActivated.addListener((a) => { if (a.windowId === windowId && ready) moved(); });
chrome.tabs.onUpdated.addListener((_, change, tab) => { if (tab.windowId === windowId && tab.active && change.status === "complete" && ready) moved(); });

document.getElementById("again").addEventListener("click", load);
load();
const press = (p) => { if (p) take(p.tabId); };
chrome.storage.onChanged.addListener((changes, area) => { if (area === "session" && changes[slot]?.newValue) press(changes[slot].newValue); });
press((await chrome.storage.session.get(slot))[slot]);
