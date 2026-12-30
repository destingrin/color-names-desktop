// Keyboard parity with the mouse.
//
// Tab walks forward through what can take focus, Shift+Tab walks back, but that is a reach: the
// arrows do the same walk sideways, so the previous element is one key away. Backspace is the
// right click — on a color it pins it to the dock, on a card in the dock it takes the card out.
// Space puts the focus down again, leaving the page as it was, with nothing ringed.
//
// Only where the page is not already using the key: a text field keeps its arrows and its
// spaces, a dialog keeps its keys, and whatever handled the key first (a menu's own arrows,
// a picture's own Escape) is left alone.

// everything that takes focus, in the order Tab would find it
const STOPS = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  "audio[controls]",
  "video[controls]",
  "[contenteditable]:not([contenteditable='false'])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

const typing = (el) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName));

// a place where a space is a space and nothing else: text, a search box, a number, a comment
const TEXTUAL = /^(text|search|email|url|password|tel|number)$/i;
const textEntry = (el) =>
  el instanceof HTMLElement &&
  (el.isContentEditable ||
    el.tagName === "TEXTAREA" ||
    (el.tagName === "INPUT" && TEXTUAL.test(el.type || "text")));

function shown(el) {
  if (!(el instanceof HTMLElement)) return false;
  if (el.disabled || el.tabIndex < 0) return false;
  if (el.closest("[inert]")) return false;
  if (el.closest("[aria-hidden='true']")) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  return getComputedStyle(el).visibility !== "hidden";
}

// the stops that are actually on the page now: hidden panels, empty docks and the like drop out
function stops() {
  return [...document.querySelectorAll(STOPS)].filter(shown);
}

// one step along that path, round and round: from nothing, the first (or the last, going back)
function walk(step) {
  const all = stops();
  if (!all.length) return;
  const at = all.indexOf(document.activeElement);
  const from = at < 0 ? (step > 0 ? -1 : 0) : at;
  all[(from + step + all.length) % all.length]?.focus();
}

// the right click, wherever the focus is: the same event a mouse would send, so every handler
// that already answers to it — pinning a color, taking a card out of the dock — answers here too
function rightClick(el) {
  if (!(el instanceof Element) || el === document.body || el === document.documentElement) return;
  el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, buttons: 2 }));
}

let installed = false;

export function initKeys() {
  if (installed) return;
  installed = true;

  // the capture phase on the window: a key we take is taken before the page's own handlers,
  // and a key the page has already claimed is never seen here at all
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      // a dialog's own keys stay its own
      if (e.target instanceof Element && e.target.closest("[aria-modal='true']")) return;
      // read by place on the keyboard, not by the letter it types: the arrows, Space and
      // Backspace sit in the same spots under any layout, Cyrillic included
      const code = e.code;
      const key = e.key;

      // Space only puts the focus down: no scroll, no click, and no color picker either —
      // whatever the focused control would have done with it
      if (code === "Space" || key === " " || key === "Spacebar") {
        if (textEntry(e.target)) return; // in a text field a space is a space
        e.preventDefault();
        e.stopPropagation();
        const el = document.activeElement;
        if (el && el !== document.body && el !== document.documentElement) el.blur();
        return;
      }

      if (typing(e.target)) return;

      if (code === "ArrowLeft" || code === "ArrowRight" || key === "ArrowLeft" || key === "ArrowRight") {
        // the list menu and the views keep their own left and right
        if (e.target instanceof Element && e.target.closest("[data-list-menu], [data-modes]")) return;
        e.preventDefault();
        walk((code || key) === "ArrowRight" ? 1 : -1);
        return;
      }

      if (code === "Backspace" || key === "Backspace") {
        e.preventDefault();
        e.stopPropagation();
        rightClick(document.activeElement);
      }
    },
    { capture: true },
  );
}
