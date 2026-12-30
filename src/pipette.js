// The screen's own eyedropper. Chromium's pipette, inside its color popup, answers "the user
// canceled the selection" the moment it is pressed under WebView2, so the app reads the screen
// itself. A low-level mouse hook takes the left click before it lands in whatever lies under it -
// another program or this app's own window - and the colour under it is what onPick gets; a
// right click calls the picking off. onPick(hex) gets the colour; wallEl, if given, is the space
// whose open page ends a picking.
// The pipette's button can be turned off in the settings, on every screen: the choice is kept,
// and the page hides the button from its first frame (style.css, html.is-pipette-off).
const OFF_KEY = "cn-pipette-off";
// hidden unless asked for: out of the way on a fresh install too
let off = true;
try {
  const kept = localStorage.getItem(OFF_KEY);
  if (kept !== null) off = kept === "1";
} catch {}
document.documentElement.classList.toggle("is-pipette-off", off);

export const pipetteOff = () => off;

export function setPipetteOff(next) {
  off = next;
  document.documentElement.classList.toggle("is-pipette-off", off);
  try {
    localStorage.setItem(OFF_KEY, off ? "1" : "0");
  } catch {}
}

export function initPipette(button, { onPick, wallEl = null } = {}) {
  if (!button) return;
  const invoke = globalThis.__TAURI_INTERNALS__?.invoke?.bind(globalThis.__TAURI_INTERNALS__);
  // a plain browser has no screen to read: the button stays out of its way
  if (!invoke) {
    button.hidden = true;
    return;
  }
  let picking = false;
  let frame = 0;
  // one screen read costs several milliseconds: asking for it sixty times a second, as the
  // animation frame did, keeps a core busy the whole time the pipette is out
  const every = 33;
  let lefts = 0;
  let rights = 0;

  function finish() {
    if (!picking) return;
    picking = false;
    clearTimeout(frame);
    document.documentElement.classList.remove("is-eyedropping");
    window.removeEventListener("keydown", off, true);
    invoke("pick_stop").catch(() => {});
  }

  function off(e) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    finish();
  }

  function take(at) {
    finish();
    if (!at) return;
    onPick?.(at);
  }

  async function look() {
    if (!picking) return;
    const at = await invoke("pick_probe", { hex: false }).catch(() => null);
    if (!picking) return;
    frame = setTimeout(look, every);
    if (!at || !picking) return;
    // the hook could not be put in place: a click would fall through into the program below
    if (at.hook === 2) return finish();
    // a colour's own page over the square leaves no button to come back to, so a picking ends
    // with it; the page open while the square stands above it is not that
    const covered = () => {
      const b = button.getBoundingClientRect();
      const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
      return !hit || !button.contains(hit);
    };
    if (at.escape || (wallEl?.querySelector(".wall__page:not(.is-leaving)") && covered())) return finish();
    // a press is worth taking note of exactly once, however many frames report it; the colour
    // and the place come from the press itself, which the hook saw before the pointer moved on
    if (at.left > lefts) {
      lefts = at.left;
      return take(at.press);
    }
    if (at.right > rights) {
      rights = at.right;
      return finish();
    }
  }

  button.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (picking) return finish();
    // the hook's own counters are the baseline: its idea of "presses so far" is the truth
    const from = await invoke("pick_start").catch(() => null);
    if (!from) return;
    lefts = from[0];
    rights = from[1];
    picking = true;
    document.documentElement.classList.add("is-eyedropping");
    window.addEventListener("keydown", off, true);
    look();
  });
}
