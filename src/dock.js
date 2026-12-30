import { copyText, toast } from "./copy.js";
import { colorURL } from "./names.js";

// The dock: colors pinned from any hex, in a strip beside the bar's palette button, for the
// visit (sessionStorage, so it follows from the wall to a color's page and through a reload).
// A pinned card is its color alone; hovered, it grows, its hex slides up on a white label,
// and the card then looks like the big one on a color's page. Clicking the color opens that
// color's page; clicking the hex copies it; a right click takes the card out. Nine at most,
// and past the window's margin it is scrolled rather than shrunk.

const KEY = "cn-dock";
const MAX = 9;
const VALID = /^#[0-9a-f]{6}$/;

let dock = null;
let rail = null;
// the first render of this document counts as a first appearance
let fresh = true;
let hexes = [];
const cards = new Map();
// the space behind the dock, if any, opening a color where it stands; a color's own page has
// no space behind it, and there the swatch stays a link to the next color's page
let openInSpace = null;

export function onDockOpen(fn) {
  openInSpace = fn;
}

// the pinned colours put away or back: the dock rolls into the palette button and out of it,
// and every palette button on the page says what it will do
let rollTimer = 0;
// while the dock rolls, the pointer is kept off it: on its way out of the button it passes
// under the cursor that clicked it, and would stay grown
function holdRoll(ms) {
  document.body.classList.add("is-dock-rolling");
  clearTimeout(rollTimer);
  rollTimer = setTimeout(() => document.body.classList.remove("is-dock-rolling"), ms);
}
// the palette's state is the block's own, not the page's: kept for the visit like the colours
const HIDDEN_KEY = "cn-dock-hidden";
function applyPinnedHidden(hidden) {
  document.body.classList.toggle("is-pins-hidden", hidden);
  for (const b of document.querySelectorAll("[data-dock-toggle]")) {
    b.setAttribute("aria-pressed", String(hidden));
    const label = hidden ? "Show the palette" : "Hide the palette";
    b.setAttribute("aria-label", label);
    b.title = label;
  }
}
export function setPinnedHidden(hidden) {
  applyPinnedHidden(hidden);
  holdRoll(550);
  try {
    sessionStorage.setItem(HIDDEN_KEY, hidden ? "1" : "0");
  } catch {}
}

// the palette can be turned off in the settings, button and all: kept for the next launch
const OFF_KEY = "cn-palette-off";
const paletteOff = () => {
  try {
    const kept = localStorage.getItem(OFF_KEY);
    return kept === null ? true : kept === "1";
  } catch {
    return true;
  }
};
export const isPaletteOff = paletteOff;
export function setPaletteOff(off) {
  try {
    localStorage.setItem(OFF_KEY, off ? "1" : "0");
  } catch {}
  document.body.classList.toggle("is-palette-off", off);
}

function load() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    const clean = raw
      .filter((h) => typeof h === "string" && VALID.test(h.toLowerCase()))
      .map((h) => h.toLowerCase());
    return [...new Set(clean)].slice(0, MAX);
  } catch {
    return [];
  }
}

function save() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(hexes));
  } catch {}
}

function sizeCards() {
  if (!dock) return;
  // compact, the palette is never shorter than the buttons beside it: its card is their
  // height less the frame's two sides (--dock-pad is 0.11 of the card). On hover it is twice
  // this, whatever the number of colours (--dock-grow in the CSS).
  const button = document.querySelector("[data-dock-toggle]");
  const compact = Math.max(16, (button?.getBoundingClientRect().height || 40) / 1.22);
  dock.style.setProperty("--dock-card", `${compact.toFixed(2)}px`);
  // the clip ends at the palette button's left, whatever the bar shows beside it now (the
  // internet button or the pipette can be away): the pinned colours never run under them
  const clip = dock.parentElement;
  const at = button?.getBoundingClientRect();
  if (clip && at?.width) {
    clip.style.setProperty("--dock-right", `${Math.max(24, Math.ceil(innerWidth - at.left + 8))}px`);
  }
  // the left limit is the home button's right edge: the palette never covers it
  const brand = document.querySelector(".wall__brand, .brand");
  const left = Math.max(24, Math.ceil((brand?.getBoundingClientRect().right || 0) + 8));
  dock.style.setProperty("--dock-left", `${left}px`);
}

// the bar can change under the dock without a resize (a button put away): pages ask for a
// new place
export const layoutDock = () => sizeCards();

function makeCard(hex) {
  const card = document.createElement("div");
  card.className = "dock__card";
  card.dataset.dockHex = hex;
  card.style.setProperty("--c", hex);

  // the color itself: opens the color's page
  const open = document.createElement("a");
  open.className = "dock__swatch";
  open.href = colorURL(hex);
  open.title = `Open ${hex} · right-click to remove`;
  open.setAttribute("aria-label", `Open ${hex} · right-click to remove`);

  // the hex on its white label: copies
  const label = document.createElement("button");
  label.type = "button";
  label.className = "dock__label";
  label.title = `Copy ${hex} · right-click to remove`;
  label.setAttribute("aria-label", `Copy ${hex} · right-click to remove`);
  const text = document.createElement("span");
  text.className = "dock__hex";
  text.textContent = hex;
  label.append(text);

  card.append(open, label);
  return card;
}

// keeps the cards that are already there, so a new one doesn't restart the others' hover
function render() {
  if (!dock) return;
  // empty before this call: the first colour waits for the palette's button to fly in
  const first = hexes.length > 0 && (dock.hidden || fresh);
  fresh = false;
  dock.hidden = hexes.length === 0;
  if (first) {
    dock.classList.remove("is-first");
    void dock.offsetWidth;
    dock.classList.add("is-first");
    // the roll in lasts 0.65s of delay plus 0.5s: no hover until it is over
    holdRoll(1200);
  }
  // the palette's icon in the bar lives by this, not by the dock's own visibility: put the palette
  // away and the icon must stay, or there would be no way to call it back
  document.body.classList.toggle("has-pins", hexes.length > 0);
  // how many are put away with it: the icon shows the number while they are, not a cross
  for (const b of document.querySelectorAll("[data-dock-toggle]")) b.dataset.pins = String(hexes.length);
  for (const [hex, el] of cards) {
    if (!hexes.includes(hex)) {
      el.remove();
      cards.delete(hex);
    }
  }
  hexes.forEach((hex, i) => {
    let el = cards.get(hex);
    if (!el) {
      el = makeCard(hex);
      cards.set(hex, el);
    }
    if (rail.children[i] !== el) rail.insertBefore(el, rail.children[i] || null);
  });
  sizeCards();
}

export function pinHex(hex) {
  const h = String(hex || "").toLowerCase();
  if (!VALID.test(h)) return;
  if (hexes.includes(h)) return toast("Already pinned");
  if (hexes.length >= MAX) return toast(`The dock is full (${MAX}) — remove a card first`);
  hexes.push(h);
  save();
  render();
  toast(`Pinned ${h}`);
}

function unpin(hex) {
  const i = hexes.indexOf(hex);
  if (i < 0) return;
  hexes.splice(i, 1);
  save();
  render();
}

// every palette button on the page, once: the palette's state is the block's, so its
// wiring is too, not each page's
function wireToggles() {
  for (const b of document.querySelectorAll("[data-dock-toggle]")) {
    if (b.dataset.pinsWired) continue;
    b.dataset.pinsWired = "1";
    b.addEventListener("click", () => setPinnedHidden(!document.body.classList.contains("is-pins-hidden")));
  }
}

export function initDock() {
  // a palette turned off in the settings is away on every page, button included
  document.body.classList.toggle("is-palette-off", paletteOff());
  wireToggles();
  if (dock) {
    // a page embedded after the wall brings its own palette button: it needs the count too
    render();
    applyPinnedHidden(document.body.classList.contains("is-pins-hidden"));
    return;
  }
  hexes = load();
  dock = document.createElement("aside");
  dock.className = "dock";
  dock.setAttribute("aria-label", "Pinned colors");
  rail = document.createElement("div");
  rail.className = "dock__rail";
  dock.append(rail);
  // the roll is clipped at the palette button's edge (CSS .dock-clip): the palette comes out
  // from under the button and goes back into it, never past it
  const clip = document.createElement("div");
  clip.className = "dock-clip";
  clip.append(dock);
  // at the head of what holds it so Tab meets the pinned colours before the bar's buttons;
  // inside the wall, the intro there (z 100) can lie over the dock (90)
  (document.querySelector(".wall") || document.body).prepend(clip);
  // it comes back with the page, as the pinned colours do
  try {
    applyPinnedHidden(sessionStorage.getItem(HIDDEN_KEY) === "1");
  } catch {}
  render();

  // a page of its own: the palette comes in with the bar's buttons, on their delay
  if (hexes.length && !document.querySelector(".wall")) dock.style.animationDelay = "0.1s";

  window.addEventListener("resize", sizeCards);
  // a button put away or brought back changes the row without a resize: watch its size
  const anchor =
    document.querySelector(".wall__nav") ||
    document.querySelector(".color-hero__tools") ||
    document.querySelector(".page-tools");
  if (anchor && globalThis.ResizeObserver) new ResizeObserver(() => sizeCards()).observe(anchor);

  // the palette grows only when a mouse moves onto it: an element that appears under a still
  // pointer is not hovered, and must not come in enlarged
  dock.addEventListener("pointermove", () => {
    if (dock.classList.contains("is-hover")) return;
    dock.classList.add("is-hover");
  });
  dock.addEventListener("pointerleave", () => dock.classList.remove("is-hover"));

  // the roll-in is one shot: its class comes off when it has played
  dock.addEventListener("animationend", (e) => {
    if (e.animationName === "dock-first") dock.classList.remove("is-first");
  });

  // the wheel scrolls the pinned colours sideways, and only over them: anywhere else it is
  // the space's own (a turn, a zoom)
  rail.addEventListener(
    "wheel",
    (e) => {
      if (rail.scrollWidth <= rail.clientWidth) return;
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!d) return;
      rail.scrollLeft += e.deltaMode === 1 ? d * 16 : d;
      e.preventDefault();
    },
    { passive: false },
  );

  // a right click pins a card that stands for a color — the whole recommendation card, the
  // page's own big card — through data-pin-hex, which the left click ignores: a card still
  // opens its color as before. A hex is not a card: its right click steps its format
  // (copy.js), so it is left to that listener, and nothing is pinned by it
  document.addEventListener(
    "contextmenu",
    (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest("[data-hex]")) return;
      const el = target.closest("[data-pin-hex]");
      if (!el) return;
      const hex = el.dataset.pinHex;
      if (!hex) return;
      e.preventDefault();
      e.stopPropagation();
      pinHex(hex);
    },
    true,
  );

  // the color itself is a card of the space when a space is behind the dock: opened there,
  // as a click on that card would, so closing it is the usual close
  rail.addEventListener("click", (e) => {
    const swatch = e.target instanceof Element ? e.target.closest(".dock__swatch") : null;
    if (!swatch) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const card = swatch.closest("[data-dock-hex]");
    if (!card || !openInSpace) return;
    if (openInSpace(card.dataset.dockHex)) e.preventDefault();
  });

  // the hex on a card copies; the color around it is a link and opens its page
  rail.addEventListener("click", async (e) => {
    const label = e.target instanceof Element ? e.target.closest(".dock__label") : null;
    if (!label) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const card = label.closest("[data-dock-hex]");
    if (!card) return;
    e.preventDefault();
    const text = card.dataset.dockHex.replace(/^#/, "");
    if (await copyText(text)) toast(`Copied ${text}`);
  });

  // a right click takes the card out
  rail.addEventListener("contextmenu", (e) => {
    const card = e.target instanceof Element ? e.target.closest("[data-dock-hex]") : null;
    if (!card) return;
    e.preventDefault();
    e.stopPropagation();
    unpin(card.dataset.dockHex);
  });

  // and so does Delete, from the keyboard
  rail.addEventListener("keydown", (e) => {
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    const card = e.target instanceof Element ? e.target.closest("[data-dock-hex]") : null;
    if (!card) return;
    e.preventDefault();
    unpin(card.dataset.dockHex);
  });
}
