// The site in pixel art, switched by the wall's pixel button, for the rest of the visit: the
// wall shows its drawings instead of the colors; on a color's page every card wears its own.
import { blankURL } from "./pixel-blank.js";
import { cacheGet, cachePut } from "./pixel-cache.js";
import { isOnline, onOnline } from "./online.js";
import { packGet } from "./pixel-pack.js";

const KEY = "cn-pixel";
// the bucket; a local preview reads it through its own server (vite.config.js), as only the
// site may read it into WebGL (CORS)
const MEDIA = location.hostname === "localhost" ? `${location.origin}/media/` : "https://media.color.pizza/";

// off unless turned on for the visit or asked for by the address (?view=pixel); the address
// asking for the colors or the cells has the last word
const view = new URLSearchParams(location.search).get("view");
let on = view === "pixel";
try {
  if (on) sessionStorage.setItem(KEY, "1");
  else if (view !== "colors" && view !== "cells") on = sessionStorage.getItem(KEY) === "1";
} catch {}
document.documentElement.classList.toggle("is-pixel", on);

export const pixelMode = () => on;

// the atlas's index, once: which slug sits in which slot, each drawing's version, the
// sheets of small drawings by name (art-colors-runner/pixel/publish.py). The edge keeps a copy
// for hours, so a drawing just published would still wear the blank chip while the page's own
// data has it: a fresh address every five minutes
const ATLAS_FRESH_MS = 5 * 60 * 1000;
let atlas = null;

// the webview can't read media.color.pizza itself (only the site's origin is allowed): in the
// app Rust fetches, in a browser the fetch goes straight
const tauriInvoke = () => globalThis.__TAURI_INTERNALS__?.invoke?.bind(globalThis.__TAURI_INTERNALS__);
const ATLAS_KEY = "the atlas";

async function fetchText(url) {
  const invoke = tauriInvoke();
  if (invoke) return invoke("fetch_media", { url });
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error(String(r.status));
  return r.text();
}

export async function mediaBytes(url) {
  // the pack first: shipped with the app, it needs neither the network nor the store
  const packed = await packGet(url);
  if (packed) return packed;
  // offline: only what was fetched before, from the store - never a request
  if (!isOnline()) {
    const kept = await cacheGet(url);
    if (!kept) throw new Error("not kept");
    return new Uint8Array(kept);
  }
  const invoke = tauriInvoke();
  const bytes = invoke
    ? new Uint8Array(await invoke("fetch_media_bytes", { url }))
    : new Uint8Array(await (await fetch(url)).arrayBuffer());
  await cachePut(url, bytes);
  return bytes;
}

const atlasData = (a) => ({
  ...a,
  slot: new Map(a.slugs.map((slug, i) => [slug, i])),
  sheetURL: (n) => `${MEDIA}pixel-atlas/${a.sheets[n]}`,
  tileURL: (i) => `${MEDIA}pixel/${a.slugs[i]}.webp?v=${a.v[i]}`,
});

export async function pixelAtlas() {
  if (atlas) return atlas;
  let text = null;
  const packed = await packGet(`${MEDIA}data/pixel-atlas.json`).catch(() => null);
  if (packed) text = new TextDecoder().decode(packed);
  else if (isOnline()) {
    const fresh = Math.floor(Date.now() / ATLAS_FRESH_MS);
    text = await fetchText(`${MEDIA}data/pixel-atlas.json?t=${fresh}`).catch(() => null);
    if (text) await cachePut(ATLAS_KEY, text);
  } else {
    text = await cacheGet(ATLAS_KEY);
  }
  if (!text) return null;
  try {
    atlas = atlasData(JSON.parse(text));
  } catch {
    return null;
  }
  return atlas;
}

export function setPixelMode(next) {
  if (next === on) return;
  on = next;
  try {
    sessionStorage.setItem(KEY, on ? "1" : "0");
  } catch {}
  document.documentElement.classList.toggle("is-pixel", on);
  if (on) pixelCards(document);
  // off: the drawings go too, or they would stay as broken pictures over the cards
  else {
    document.querySelectorAll(".swatchcard__pixel").forEach((el) => el.remove());
    forgetTiles();
  }
  window.dispatchEvent(new CustomEvent("pixelmode", { detail: on }));
}

// a color's address says so while pixel art is on, so a link passed along opens it the same way;
// once it's off, no longer, or the address would turn it back on
export function withPixel(href) {
  const url = new URL(href, location.href);
  if (on) url.searchParams.set("view", "pixel");
  else if (url.searchParams.get("view") === "pixel") url.searchParams.delete("view");
  return url.href;
}

// The whole pixel set comes down at the first turning on of the online mode and stays in the
// store: after that the pixel art is all local. A marker in the store says it is complete; the
// cache's Clear takes it with the pictures, and the next online start brings them again.
const ALL_KEY = "the whole pixel set";
let pulling = false;

export async function pullPixelArt() {
  // a plain browser has no bucket behind it to read the pictures from: only the app fetches
  if (pulling || !isOnline() || !tauriInvoke()) return;
  // the pack ships the whole set already: nothing to pull
  if (await packGet(`${MEDIA}data/pixel-atlas.json`)) return;
  if (await cacheGet(ALL_KEY)) return;
  const a = await pixelAtlas().catch(() => null);
  if (!a) return;
  pulling = true;
  try {
    const queue = a.slugs.map((_, i) => a.tileURL(i)).concat(a.sheets.map((_, n) => a.sheetURL(n)));
    let failed = 0;
    const one = async () => {
      while (queue.length && isOnline()) {
        const url = queue.shift();
        if (await cacheGet(url)) continue;
        await mediaBytes(url).catch(() => failed++);
      }
    };
    // a few at a time: the files are small, the requests many
    await Promise.all(Array.from({ length: 8 }, one));
    // anything missed stays for the next online start: the marker is only set on a whole set
    if (isOnline() && !failed && !queue.length) await cachePut(ALL_KEY, "1");
  } finally {
    pulling = false;
  }
}

if (isOnline()) pullPixelArt();
onOnline((on) => on && pullPixelArt());

// The drawing's own bytes, from the store: one blob URL per drawing, kept for the page. A
// picture already here looks the same online or off - the online mode only decides whether
// what is missing may be fetched.
const tileURLs = new Map();

function forgetTiles() {
  for (const url of tileURLs.values()) URL.revokeObjectURL(url);
  tileURLs.clear();
}

export async function pixelTile(a, i) {
  const url = a.tileURL(i);
  const had = tileURLs.get(url);
  if (had) return had;
  const bytes = (await packGet(url)) || (await cacheGet(url)) || (isOnline() ? await mediaBytes(url).catch(() => null) : null);
  if (!bytes) return null;
  const blob = URL.createObjectURL(new Blob([bytes], { type: "image/webp" }));
  tileURLs.set(url, blob);
  return blob;
}
// a kept drawing's own blob URL, by its network address: null when the store has none
export async function localPixel(url) {
  const had = tileURLs.get(url);
  if (had) return had;
  const bytes = (await packGet(url)) || (await cacheGet(url));
  if (!bytes) return null;
  const blob = URL.createObjectURL(new Blob([bytes], { type: "image/webp" }));
  tileURLs.set(url, blob);
  return blob;
}

// each card that knows its color's slug gets its drawing on top, once pixel art is on
export async function pixelCards(root) {
  if (!on) return;
  const a = await pixelAtlas().catch(() => null);
  if (!a) return;
  for (const card of root.querySelectorAll(".swatchcard[data-slug]")) {
    const upper = card.querySelector(".swatchcard__upper");
    const had = upper?.querySelector(".swatchcard__pixel");
    const i = a.slot.get(card.dataset.slug);
    const hex = card.style.getPropertyValue("--c-color");
    // a drawing handed over from the wall may wear a network address, or one the gate took
    // away: the store's own replaces it, so online and off look the same
    const worn = had?.getAttribute("src") || "";
    const local = worn.startsWith("blob:") || worn.startsWith("data:");
    if (!upper || (i === undefined && !hex) || (had?.dataset.slug === card.dataset.slug && local)) continue;
    had?.remove();
    const src = i === undefined ? blankURL(hex) : await pixelTile(a, i);
    // a drawing that cannot come (offline, not kept) leaves nothing: no broken sign
    if (!src) continue;
    const img = Object.assign(document.createElement("img"), {
      className: "swatchcard__pixel",
      src,
      alt: "",
      decoding: "async",
    });
    img.dataset.slug = card.dataset.slug;
    img.addEventListener("error", () => img.remove());
    upper.append(img);
  }
}
