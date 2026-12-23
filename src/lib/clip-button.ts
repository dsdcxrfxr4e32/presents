/**
 * The "Save to presents" button (founder, 23 Dec 2026): a bookmark the designer keeps in her own browser. Pressed on
 * a product page, it opens her presents window and hands it the page as she sees it, so the card is filled from
 * what her browser already shows. A shop's robot check never comes into it, and trade sites she is signed in to
 * work too. The page's photos are fetched by her browser when the window asks for them.
 *
 * The code runs inside the shop's page, so it stays small, plain, and talks only to the presents window it opened.
 */
export const CLIP_WINDOW = "presents_clip";
export const CLIP_HTML_LIMIT = 1_200_000;

export function clipButtonCode(origin: string): string {
  const js = `(function(){var O=${JSON.stringify(origin)},d=document,K="__presents_clip";
if(window[K]){try{window[K]()}catch(e){}}
var w=window.open(O+"/clip","${CLIP_WINDOW}","width=480,height=780");
if(!w){var n=d.createElement("div");n.textContent="Allow pop-ups for this page, then press Save to presents again.";n.style.cssText="position:fixed;z-index:2147483647;top:16px;right:16px;background:#1f1b16;color:#fff;font:14px/1.4 system-ui,sans-serif;padding:12px 16px;border-radius:12px;max-width:280px;box-shadow:0 8px 30px rgba(0,0,0,.25)";d.body.appendChild(n);setTimeout(function(){n.remove()},7000);return}
var c=d.documentElement.cloneNode(true),x=c.querySelectorAll('script:not([type="application/ld+json"]),style,svg,iframe,link[rel="stylesheet"]'),i;
for(i=0;i<x.length;i++)x[i].remove();
var h=c.outerHTML;if(h.length>${CLIP_HTML_LIMIT})h=h.slice(0,${CLIP_HTML_LIMIT});
function on(e){if(e.origin!==O||e.source!==w)return;var m=e.data||{};
if(m.t==="ready")w.postMessage({t:"page",url:location.href,html:h},O);
if(m.t==="images")(m.urls||[]).slice(0,8).forEach(function(u){fetch(u).then(function(r){if(!r.ok)throw 0;return r.blob()}).then(function(b){w.postMessage({t:"image",url:u,blob:b},O)}).catch(function(){w.postMessage({t:"image",url:u,blob:null},O)})})}
addEventListener("message",on);window[K]=function(){removeEventListener("message",on)};try{w.focus()}catch(e){}})();`;
  return "javascript:" + encodeURIComponent(js.replace(/\n/g, ""));
}
