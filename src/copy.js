import { OFFLINE } from "./offline.js";
import { FORMATS } from "./formats.js";
// Copying a value to the clipboard, with a toast to say it went.
//
// Anything marked with data-hex copies that value on a left click: the wall's results, a
// color's page (the card, its stats line, the fill section). One delegated listener does
// them all, in the capture phase, so the hex wins over whatever sits around it (a result
// button that would open the color, a card that would tilt) and no page repeats the code.
//
// A hex is also a readout with three ways to write the same color: the hex itself, RGB, HSL,
// in that ring. A right click on the hex steps to the next one — only on the hex, a right
// click anywhere else on a card still pins it — and a left click copies what is written
// there without its label: 007ec7, 0 126 199, 202° 100% 39%. The choice lives on the element,
// so a page built again (or another color's page) starts at the hex, as asked.
//
// The hex says HEX where the others say RGB and HSL, and writes its digits without the hash, so
// a card reads "HEX 007ec7" as it later reads "RGB 0 126 199". A field marked fixed (the color
// page's own two hexes, whose value is the page's address) keeps the hash, takes no label and
// has no other way of writing it: a right click on it does nothing at all.

// the order a right click steps through, and the label each one writes before its value
const RING = ["hex", "rgb", "hsl"];
const LABEL = { hex: "HEX", rgb: "RGB", hsl: "HSL" };
const NEXT = { hex: "RGB", rgb: "HSL", hsl: "HEX" };

// a field with one way of writing it: the hex, hash and all, and no right click
const isFixed = (el) => el.dataset.fixed !== undefined;

let toastEl = null;
let toastTimer = 0;

// the little pill at the bottom of the window, the same on every page
export function toast(text) {
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.className = "toast";
    toastEl.setAttribute("role", "status");
    toastEl.setAttribute("aria-live", "polite");
    document.body.append(toastEl);
  }
  toastEl.textContent = text;
  // a fresh show restarts the fade, even when the text is the same as before
  toastEl.classList.remove("is-visible");
  void toastEl.offsetWidth;
  toastEl.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("is-visible"), 1600);
}

// the clipboard, with a selection-copy fallback for when the async one is refused
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0";
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

const digits = (hex) => String(hex).replace(/^#/, "").toLowerCase();

// what the hex shows, and what it copies: the value on its own, the way the stats line copies
export function readout(hex, format = "hex") {
  if (format === "rgb") return FORMATS.rgb.fn(hex);
  if (format === "hsl") return FORMATS.hsl.fn(hex);
  return digits(hex);
}

// the label, then the value: a small caption in front of the numbers, as the stats line has it.
// A fixed field is the color's address on its page: the hash, no caption, and no next step.
function paint(el) {
  const hex = el.dataset.hex;
  if (!hex) return;
  const bare = digits(hex);
  const text = document.createElement("span");
  text.className = "hex-value";
  if (isFixed(el)) {
    text.textContent = `#${bare}`;
    el.dataset.copy = bare;
    el.replaceChildren(text);
    el.title = `Copy ${bare}`;
    if (el.getAttribute("role") === "button") el.setAttribute("aria-label", `Copy ${bare}`);
    return;
  }
  const format = RING.includes(el.dataset.format) ? el.dataset.format : "hex";
  el.dataset.format = format;
  const value = readout(hex, format);
  el.dataset.copy = value;
  const nodes = [];
  if (LABEL[format]) {
    const label = document.createElement("i");
    label.className = "hex-label";
    label.textContent = LABEL[format];
    nodes.push(label);
  }
  // the digits alone: the card says HEX in front of them, as it says RGB in front of the numbers
  text.textContent = value;
  nodes.push(text);
  el.replaceChildren(...nodes);
  el.title = `Copy ${value} · right-click for ${NEXT[format]}`;
  if (el.getAttribute("role") === "button") el.setAttribute("aria-label", `Copy ${value}`);
}

// a right click on the hex steps to the next way of writing the color, and only on the hex:
// the card around it keeps its own right click. A fixed field has one way only, so it is left be
function step(el) {
  if (isFixed(el)) return;
  const at = RING.indexOf(el.dataset.format || "hex");
  el.dataset.format = RING[(at + 1) % RING.length];
  paint(el);
}

// a hex shown somewhere: it copies on a click, and says so under the pointer and to the
// keyboard (inside a button it stays a plain span: a focusable element there would be wrong,
// and a heading keeps its heading role: the click is a shortcut, not its only way). Fixed: the
// color page's own hexes, written one way only
export function markHex(el, hex, { fixed = false } = {}) {
  if (!el || !hex) return;
  el.dataset.hex = hex;
  el.dataset.format = "hex";
  if (fixed) el.dataset.fixed = "hex";
  else delete el.dataset.fixed;
  if (el.closest("button, a, [role='button']") || el.hasAttribute("tabindex")) {
    paint(el);
    return;
  }
  if (!["SPAN", "I", "B", "SMALL", "DD", "LI"].includes(el.tagName)) {
    paint(el);
    return;
  }
  el.tabIndex = 0;
  el.setAttribute("role", "button");
  paint(el);
}

const installed = new WeakSet();

// the browser's own menu has nothing to offer here: reload, back, save, print
let noMenu = false;
function initNoMenu() {
  if (noMenu || !OFFLINE) return;
  noMenu = true;
  addEventListener(
    "contextmenu",
    (e) => {
      // a hex takes the event first and steps its format (below); a card pins (dock.js)
      if (!e.defaultPrevented) e.preventDefault();
    },
    { capture: false },
  );
}

export function initHexCopy(root = document) {
  initNoMenu();
  if (installed.has(root)) return;
  installed.add(root);

  root.addEventListener(
    "click",
    async (e) => {
      // a left click, without the keys that mean something else (a new tab, a download)
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const el = e.target instanceof Element ? e.target.closest("[data-hex]") : null;
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      const text = el.dataset.copy || digits(el.dataset.hex);
      if (await copyText(text)) toast(`Copied ${text}`);
    },
    true,
  );

  // a right click on a hex steps it: hex, RGB, HSL, and round again (never a pin: the card
  // around it is the thing that pins, and dock.js leaves this event alone). A fixed field has
  // one way of writing it, so the browser menu is still kept away and nothing else happens
  root.addEventListener(
    "contextmenu",
    (e) => {
      const el = e.target instanceof Element ? e.target.closest("[data-hex]") : null;
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      step(el);
    },
    true,
  );

  // the same for the keyboard, on the hexes that can take focus
  root.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const el = e.target instanceof Element ? e.target.closest("[data-hex]") : null;
    if (!el || el.getAttribute("role") !== "button") return;
    e.preventDefault();
    e.stopPropagation();
    el.click();
  });

  // Shift+F10 and the menu key are a right click without a pointer: they step too
  root.addEventListener("keydown", (e) => {
    if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
    const el = e.target instanceof Element ? e.target.closest("[data-hex]") : null;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    step(el); // a fixed field steps nowhere: it is written one way only
  });
}
