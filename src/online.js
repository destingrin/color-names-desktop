// Online mode: off unless turned on. The window keeps it in sessionStorage, so a page reload or
// a color's page of its own does not drop it; across launches it stays only with Always online
// or Keep preferences (localStorage). While it is on, a color's page fills in what the offline
// copy lacks from the live site.
import { toast } from "./copy.js";
import { keepOn } from "./keep.js";

const KEY = "cn-online";
// Always online: the setting that turns the online mode on and takes its button away
const ALWAYS = "cn-always";
let always = false;
let on = false;
try {
  always = localStorage.getItem(ALWAYS) === "1";
  // the window's own session keeps the mode across reloads and full-page moves; across
  // launches it stays only while Keep preferences asks for it
  on = always || sessionStorage.getItem(KEY) === "1" || (keepOn() && localStorage.getItem(KEY) === "1");
} catch {}
const listeners = new Set();

export const isOnline = () => on;
export const isAlways = () => always;

// the window's own requests obey this: off, the webview is answered nothing from the internet
const tellRust = () => globalThis.__TAURI_INTERNALS__?.invoke?.("set_online", { on }).catch(() => {});

export function onOnline(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Pictures from the internet only while the mode is on. What was shown before stays: the
// webview keeps it in its cache for the day. Anything else keeps its place, as a placeholder
// tinted from the page's own colors.
const MEDIA_KEY = "cn-media";
const MEDIA_DAY = 24 * 60 * 60 * 1000;
const seenMedia = new Set();
let mediaAt = 0;
let mediaWired = false;

function loadMedia() {
  try {
    const kept = JSON.parse(localStorage.getItem(MEDIA_KEY) || "null");
    if (!kept || Date.now() - kept.at > MEDIA_DAY) return;
    mediaAt = kept.at;
    for (const u of kept.urls || []) seenMedia.add(u);
  } catch {}
}

function saveMedia() {
  try {
    mediaAt ||= Date.now();
    localStorage.setItem(MEDIA_KEY, JSON.stringify({ at: mediaAt, urls: [...seenMedia] }));
  } catch {}
}


const fromInternet = (src) => {
  try {
    const u = new URL(src, location.href);
    return (u.protocol === "http:" || u.protocol === "https:") && u.origin !== location.origin;
  } catch {
    return false;
  }
};

let tints = null;
function tintOf(img) {
  tints ??= [...document.querySelectorAll("[data-neighbors] .swatchcard, .neighbor .swatchcard")]
    .map((el) => el.style.getPropertyValue("--c-color"))
    .filter(Boolean);
  const page = getComputedStyle(document.documentElement).getPropertyValue("--page-color").trim();
  const pool = tints.length ? tints : page ? [page] : [];
  if (!pool.length) return "";
  const key = [...(img.dataset.mediaWanted || "")].reduce((n, c) => n + c.charCodeAt(0), 0);
  return pool[key % pool.length];
}

function hold(img, force = false) {
  const src = img.getAttribute("src");
  if (!src || !fromInternet(src) || (!force && (isOnline() || seenMedia.has(src)))) return;
  img.dataset.mediaWanted = src;
  if (img.dataset.mediaAlt === undefined) img.dataset.mediaAlt = img.getAttribute("alt") || "";
  img.removeAttribute("src");
  img.setAttribute("alt", "");
  img.classList.add("is-media-off");
  const tint = tintOf(img);
  if (tint) img.style.setProperty("--media-tint", tint);
}

function release(img) {
  const src = img.dataset.mediaWanted;
  if (!src) return;
  delete img.dataset.mediaWanted;
  img.classList.remove("is-media-off");
  img.style.removeProperty("--media-tint");
  if (img.dataset.mediaAlt !== undefined) {
    img.setAttribute("alt", img.dataset.mediaAlt);
    delete img.dataset.mediaAlt;
  }
  img.src = src;
}

function wireMediaGate() {
  if (mediaWired) return;
  mediaWired = true;
  loadMedia();
  const scan = (root) => {
    if (root instanceof HTMLImageElement) hold(root);
    root.querySelectorAll?.("img").forEach((img) => hold(img));
  };
  scan(document);
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === "attributes") hold(m.target);
      else for (const n of m.addedNodes) if (n instanceof Element) scan(n);
    }
  }).observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["src"],
  });
  // a picture that came in is one the cache now holds
  addEventListener(
    "load",
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      const src = img.getAttribute("src");
      if (!src || !fromInternet(src) || seenMedia.has(src)) return;
      seenMedia.add(src);
      saveMedia();
    },
    true,
  );
  // one that failed anyway - its cache entry gone, the network refused - keeps its place
  addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      const src = img.getAttribute("src");
      if (src && seenMedia.delete(src)) saveMedia();
      hold(img, true);
    },
    true,
  );
  onOnline((on) => {
    if (on) document.querySelectorAll("img[data-media-wanted]").forEach(release);
  });
}

// the window's own session: what a reload of a color's page or a page of its own reads back
function rememberSession() {
  try {
    sessionStorage.setItem(KEY, on ? "1" : "0");
  } catch {}
}

// the mode itself: the globe turns it over while Always online is off
export function setOnline(next) {
  // Always online holds it on; only the setting can let it go
  if (always) next = true;
  if (next === on) return;
  on = next;
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {}
  rememberSession();
  tellRust();
  for (const fn of listeners) fn(on, always);
}

// the mode as it stands, written down now: Keep preferences turned on mid-session keeps it
// for the next launch without waiting for the globe to be clicked
export function rememberOnline() {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {}
  rememberSession();
}

// the setting: on turns the online mode on and takes its button away; off brings the button
// back, the mode as it was
export function setAlways(next) {
  if (next === always) return;
  always = next;
  try {
    localStorage.setItem(ALWAYS, always ? "1" : "0");
  } catch {}
  if (always) {
    on = true;
    try {
      localStorage.setItem(KEY, "1");
    } catch {}
  }
  rememberSession();
  tellRust();
  for (const fn of listeners) fn(on, always);
}

// the bar's globe, where a page has one: it shows the mode and turns it over
export function wireOnline(el) {
  if (!el || el.dataset.onlineWired) return;
  el.dataset.onlineWired = "1";
  const paint = () => {
    el.hidden = always;
    el.classList.toggle("is-on", on);
    el.setAttribute("aria-pressed", String(on));
    const label = on ? "Turn the online mode off" : "Turn the online mode on";
    el.setAttribute("aria-label", label);
    el.title = label;
  };
  paint();
  onOnline(paint);
  el.addEventListener("click", () => setOnline(!on));
}

// the online mode's own state: every globe on the page wired, told to Rust, and the pictures'
// gate wired. Its switch is also in the settings page.
export function initOnline() {
  for (const el of document.querySelectorAll("[data-online-toggle]")) wireOnline(el);
  tellRust();
  wireMediaGate();
}

// a page that cannot reach the site says so once
export function onlineFailed() {
  toast("Could not reach names.color.pizza");
}
