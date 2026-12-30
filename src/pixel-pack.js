// The pixel art that ships with the app: one pack file, read through Rust by its media path.
// A file here is served the same with the online mode on or off; what the pack lacks falls
// back to the network and the store as before, so a new drawing still arrives.
const invoke = () => globalThis.__TAURI_INTERNALS__?.invoke?.bind(globalThis.__TAURI_INTERNALS__);
// what came from the pack, by key: the bytes, or null when it has none
const kept = new Map();
let noPack = false;

// a media address as the pack names it: "pixel/<slug>.webp", "pixel-atlas/<name>", "data/..."
export function packKey(url) {
  try {
    const path = new URL(url, location.href).pathname.replace(/^\//, "");
    return path.startsWith("media/") ? path.slice(6) : path;
  } catch {
    return "";
  }
}

// the file's bytes, or null: no pack (a browser, an older build), or not in it
export async function packGet(url) {
  const call = invoke();
  if (!call || noPack) return null;
  const key = packKey(url);
  if (!key.startsWith("pixel/") && !key.startsWith("pixel-atlas/") && !key.startsWith("data/")) return null;
  if (kept.has(key)) return kept.get(key);
  let bytes = null;
  try {
    bytes = new Uint8Array(await call("pixel_read", { key }));
  } catch (e) {
    // no pack beside the app at all: don't ask again for every drawing
    if (String(e).includes("no pixel pack")) noPack = true;
  }
  kept.set(key, bytes);
  return bytes;
}
