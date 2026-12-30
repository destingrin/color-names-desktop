import { pageGet, pagePut } from "./pixel-cache.js";

// Save loaded pages info: a setting of its own, kept for the next launch. On, what a color's
// page loads is kept under its address, so the page opens again with no request.
const KEY = "cn-save-pages";
let on = true;
try {
  const kept = localStorage.getItem(KEY);
  if (kept !== null) on = kept === "1";
} catch {}

export const savePages = () => on;

export function setSavePages(next) {
  on = next;
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {}
}

export const keptPage = (url) => (on ? pageGet(url) : Promise.resolve(null));
export const keepPage = (url, text) => (on ? pagePut(url, text) : Promise.resolve());
