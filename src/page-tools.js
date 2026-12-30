import { initDock } from "./dock.js";
import { initPipette } from "./pipette.js";
import { initOnline } from "./online.js";
import { wireExternalLinks } from "./external-links.js";
import { colorURL } from "./names.js";

// The palette and the pipette on every page, not only the wall: one block, its own state
// (dock.js keeps the pinned colours and whether they are put away, in sessionStorage, so both
// follow from page to page). A page that brings its own buttons keeps them; one without gets
// the wall's, in a row at the top right.
const PALETTE_SVG = `<svg viewBox="0 0 20 20" aria-hidden="true">
  <g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
    <path d="M10 3.6C6.1 3.6 3.1 6.2 3.1 9.6c0 3.3 2.7 5.5 5.6 5.5.9 0 1.6-.6 1.6-1.4 0-.5-.2-.9-.5-1.2-.3-.3-.5-.6-.5-1 0-.7.6-1.2 1.3-1.2h1.7c2.1 0 3.8-1.5 3.8-3.4 0-2.2-2.7-3.9-6.1-3.9Z" />
    <circle cx="6.9" cy="7.3" r="0.95" fill="currentColor" stroke="none" />
    <circle cx="9.7" cy="6.1" r="0.95" fill="currentColor" stroke="none" />
    <circle cx="12.5" cy="7" r="0.95" fill="currentColor" stroke="none" />
    <circle cx="7.1" cy="10.5" r="0.95" fill="currentColor" stroke="none" />
  </g>
  <path class="wall__palette-strike" d="M3 3l14 14M17 3L3 17" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
</svg>`;

const PIPETTE_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true">
  <path d="M17.66 5.41l.92.92-2.69 2.69-.92-.92 2.69-2.69M17.67 3c-.26 0-.51.1-.71.29l-3.12 3.12-1.93-1.91-1.41 1.41 1.42 1.42L3 16.25V21h4.75l8.92-8.92 1.42 1.42 1.41-1.41-1.92-1.92 3.12-3.12c.4-.4.4-1.03.01-1.42l-2.34-2.34c-.2-.19-.45-.29-.7-.29zM6.92 19L5 17.08l8.06-8.06 1.92 1.92L6.92 19z" />
</svg>`;

function paletteButton() {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "wall__palette";
  b.dataset.dockToggle = "";
  b.setAttribute("aria-pressed", "false");
  b.setAttribute("aria-label", "Hide the palette");
  b.title = "Hide the palette";
  b.innerHTML = PALETTE_SVG;
  return b;
}

function pipetteButton() {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "wall__pipette";
  b.dataset.eyedrop = "";
  b.setAttribute("aria-label", "Pick a color from the screen");
  b.title = "Pick a color from the screen";
  b.innerHTML = PIPETTE_SVG;
  return b;
}

// the buttons a page doesn't bring itself
function buttons() {
  const hasPalette = document.querySelector("[data-dock-toggle]");
  const hasPipette = document.querySelector("[data-eyedrop]");
  if (hasPalette && hasPipette) return;
  let bar = document.querySelector(".page-tools");
  if (!bar) {
    bar = document.createElement("div");
    bar.className = "page-tools";
    document.body.append(bar);
    document.body.classList.add("has-page-tools");
  }
  if (!hasPalette) bar.append(paletteButton());
  if (!hasPipette) bar.append(pipetteButton());
}

let wired = false;

// pipette: { onPick, wallEl } where the page has something of its own to do with the colour;
// by default it opens the colour's page, as the one on a colour's page does
export function initPageTools({ pipette } = {}) {
  buttons();
  initDock();
  initOnline();
  wireExternalLinks();
  if (wired) return;
  wired = true;
  const button = document.querySelector("[data-eyedrop]");
  if (!button) return;
  initPipette(button, {
    wallEl: pipette?.wallEl ?? null,
    onPick: pipette?.onPick ?? ((hex) => (location.href = colorURL(hex))),
  });
}
