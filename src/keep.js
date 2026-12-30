// Keep preferences: on, the next launch comes back as this one was left — the online mode,
// the view the space was showing and the colorspace it was laid out in. Off unless asked for;
// the address still has the last word, the wall's own script reads ?view= and ?model= before
// anything here is asked.
const KEEP_KEY = "cn-keep";
const VIEW_KEY = "cn-view";
const MODEL_KEY = "cn-model";

let keep = false;
try {
  keep = localStorage.getItem(KEEP_KEY) === "1";
} catch {}

export const keepOn = () => keep;

// the setting: off drops the key, so the next launch is as a first one
export function setKeep(next) {
  keep = !!next;
  try {
    if (keep) localStorage.setItem(KEEP_KEY, "1");
    else localStorage.removeItem(KEEP_KEY);
  } catch {}
}

// the view the space is showing (colors, cells, pixel, plain, az), kept while the setting is on
export function saveView(view) {
  if (!keep || !view) return;
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {}
}

export function savedView() {
  try {
    return localStorage.getItem(VIEW_KEY);
  } catch {
    return null;
  }
}

// the colorspace picked (rgb, oklab, oklch, hsl), kept the same way as the view
export function saveModel(model) {
  if (!keep || !model) return;
  try {
    localStorage.setItem(MODEL_KEY, model);
  } catch {}
}
