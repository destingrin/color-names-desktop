// The settings page: a frosted sheet over the space, opened by the bar's ? button and closed
// by its cross. A row is a name and a switch, or a name and a reading; the cache rows are the
// desktop's own (the webview's files on this computer), so a browser leaves them out.
import { isAlways, onOnline, setAlways } from "./online.js";
import { isPaletteOff, layoutDock, setPaletteOff } from "./dock.js";
import { keepOn, setKeep } from "./keep.js";
import { savePages, setSavePages } from "./save-pages.js";
import { reduceMotion } from "./wall/math.js";
import { pipetteOff, setPipetteOff } from "./pipette.js";
import { isColorspaceOff, isSearchOff, setColorspaceOff, setSearchOff } from "./wall-bars.js";
import { cacheClear } from "./pixel-cache.js";
import { SHINES } from "./shines.js";
import { cardShine, setCardShine, tiltCard } from "./tilt.js";

const invoke = () => globalThis.__TAURI_INTERNALS__?.invoke?.bind(globalThis.__TAURI_INTERNALS__);

// bytes as the reading shows them: one decimal of the unit that fits
export function size(bytes) {
  if (!bytes) return "0 MB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

const cap = (word) => word[0].toUpperCase() + word.slice(1);

export function initSettings(root, { random, returnTo, onKeepChange } = {}) {
  const sheet = root.querySelector("[data-settings]");
  if (!sheet) return { open() {}, close() {}, isOpen: () => false };
  const q = (s) => sheet.querySelector(s);
  const x = q("[data-settings-x]");
  const call = invoke();

  const switches = new Map([...sheet.querySelectorAll("[data-setting]")].map((el) => [el.dataset.setting, el]));
  const setSwitch = (key, on) => {
    const el = switches.get(key);
    if (!el) return;
    el.setAttribute("aria-checked", String(!!on));
  };

  // Always online: the setting, not the mode - on, it turns the mode on and the globe goes;
  // off, the globe is back and turns the mode itself
  setSwitch("online", isAlways());
  switches.get("online")?.addEventListener("click", () => {
    setAlways(!isAlways());
    setSwitch("online", isAlways());
    // the globe gone or back moves the buttons beside it
    layoutDock();
  });
  onOnline(() => setSwitch("online", isAlways()));

  // the palette: its button in the bar, and the pinned colours with it, shown or turned off
  setSwitch("palette", isPaletteOff());
  switches.get("palette")?.addEventListener("click", () => {
    setPaletteOff(!isPaletteOff());
    setSwitch("palette", isPaletteOff());
    // the button gone or back moves the others
    layoutDock();
  });

  // the wall's bars: the search field and the colorspace pill, shown or hidden
  setSwitch("search", isSearchOff());
  switches.get("search")?.addEventListener("click", () => {
    setSearchOff(!isSearchOff());
    setSwitch("search", isSearchOff());
  });
  setSwitch("colorspace", isColorspaceOff());
  switches.get("colorspace")?.addEventListener("click", () => {
    setColorspaceOff(!isColorspaceOff());
    setSwitch("colorspace", isColorspaceOff());
  });

  // the pipette: its button out of the way on every screen, for whoever has no use for it
  setSwitch("pipette", pipetteOff());
  switches.get("pipette")?.addEventListener("click", () => {
    setPipetteOff(!pipetteOff());
    setSwitch("pipette", pipetteOff());
    // the button gone or back moves the palette's place
    layoutDock();
  });

  // Save loaded pages info: what a page loads is kept for offline, or not
  setSwitch("save-pages", savePages());
  switches.get("save-pages")?.addEventListener("click", () => {
    setSavePages(!savePages());
    setSwitch("save-pages", savePages());
  });

  // Keep preferences: the online mode and the last view come back on the next launch, or the
  // launch starts fresh; the wall writes the view down now when it is turned on
  setSwitch("keep", keepOn());
  switches.get("keep")?.addEventListener("click", () => {
    setKeep(!keepOn());
    setSwitch("keep", keepOn());
    onKeepChange?.(keepOn());
  });

  // the version the app was built as, from the app itself (a browser has none to tell)
  const versionRow = q('[data-row="version"]');
  const versionValue = q('[data-value="version"]');
  if (call && versionRow) {
    call("app_version")
      .then((version) => {
        versionValue.textContent = `v${version}`;
        versionValue.classList.add("is-on");
        versionRow.hidden = false;
      })
      .catch(() => {});
  }

  // ---- the cache: its size now, the button that clears it, and where it lives -----------
  const cacheRow = q('[data-row="cache"]');
  const cacheValue = q('[data-value="cache"]');
  const cachePath = q("[data-cache-path]");
  const cacheClearButton = q("[data-cache-clear]");
  const cacheOpen = q("[data-cache-open]");
  let asked = 0;

  async function refreshCache() {
    if (!call) return;
    const me = ++asked;
    const info = await call("cache_info").catch(() => null);
    if (!info || me !== asked) return;
    cacheValue.textContent = size(info.bytes);
    cacheValue.classList.add("is-on");
    cachePath.textContent = info.path;
    cachePath.title = info.path;
  }

  if (call && cacheRow) {
    cacheRow.hidden = false;
    refreshCache();
    cacheOpen?.addEventListener("click", () => call("open_cache_folder").catch(() => {}));
    cacheClearButton?.addEventListener("click", async () => {
      cacheClearButton.disabled = true;
      cacheValue.textContent = "\u2026";
      cacheValue.classList.remove("is-on");
      try {
        // what the page keeps itself: the pixel store, its pictures, any cache storage
        await cacheClear();
        try {
          localStorage.removeItem("cn-media");
        } catch {}
        if (globalThis.caches) {
          for (const key of await caches.keys().catch(() => [])) await caches.delete(key).catch(() => {});
        }
        // and the webview's own files; what it holds open is left and goes at the next launch
        await call("cache_clear").catch(() => {});
      } finally {
        await refreshCache();
        cacheClearButton.disabled = false;
      }
    });
  }

  // ---- the full database: its folder, its size and the download ------------------------
  const downloadRow = q('[data-row="download"]');
  const downloadValue = q('[data-value="download"]');
  const downloadPath = q("[data-download-path]");
  const downloadNote = q("[data-download-note]");
  const downloadButton = q("[data-download-start]");
  const downloadClear = q("[data-download-clear]");
  const downloadChoose = q("[data-download-choose]");
  const downloadOpen = q("[data-download-open]");
  let downloadTimer = 0;

  async function showDownload(fresh) {
    if (!call || !downloadRow) return;
    const info = await call("download_info", { fresh }).catch(() => null);
    if (!info) return;
    downloadValue.textContent = size(info.bytes);
    downloadValue.classList.add("is-on");
    downloadPath.textContent = info.folder;
    downloadPath.title = info.folder;
    downloadButton.textContent = info.running ? "Stop" : "Download";
    downloadButton.dataset.running = String(info.running);
    downloadNote.textContent = info.running
      ? `${info.done.toLocaleString("en-US")} of ${info.total.toLocaleString("en-US")} files`
      : info.failed
        ? `${info.failed.toLocaleString("en-US")} files could not come; Download tries them again`
        : "";
    clearInterval(downloadTimer);
    downloadTimer = info.running ? setInterval(() => showDownload(false), 1500) : 0;
  }

  if (call && downloadRow) {
    downloadRow.hidden = false;
    downloadButton?.addEventListener("click", async () => {
      if (downloadButton.dataset.running === "true") await call("download_stop").catch(() => {});
      else await call("download_start").catch(() => {});
      showDownload(true);
    });
    downloadClear?.addEventListener("click", async () => {
      await call("download_clear").catch(() => {});
      showDownload(true);
    });
    downloadChoose?.addEventListener("click", async () => {
      await call("download_choose").catch(() => {});
      showDownload(true);
    });
    downloadOpen?.addEventListener("click", () => call("open_download_folder").catch(() => {}));
  }

  // ---- the card's foil: picked from a menu, kept, and tried on the sample card ----------
  const shineOpen = q("[data-shine-open]");
  const shineMenu = q("[data-shine-menu]");
  const shineName = q("[data-shine-name]");
  let kind = cardShine();

  const markShine = () => {
    if (shineName) shineName.textContent = cap(kind);
    for (const b of shineMenu?.querySelectorAll("[data-shine]") || []) {
      b.setAttribute("aria-checked", String(b.dataset.shine === kind));
    }
  };
  if (shineMenu) {
    for (const shine of SHINES) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", "false");
      b.dataset.shine = shine;
      b.textContent = cap(shine);
      shineMenu.append(b);
    }
    markShine();
  }

  const openShine = (on) => {
    if (!shineMenu || !shineOpen) return;
    shineOpen.setAttribute("aria-expanded", String(on));
    shineMenu.hidden = !on;
    if (on) shineMenu.querySelector('[aria-checked="true"]')?.focus();
  };
  shineOpen?.addEventListener("click", () => openShine(shineMenu.hidden));
  shineMenu?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-shine]");
    if (!b) return;
    kind = b.dataset.shine;
    setCardShine(kind);
    markShine();
    openShine(false);
    shineOpen.focus();
    sample?.want(kind);
    sample?.holo(kind);
  });
  shineMenu?.addEventListener("keydown", (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...shineMenu.querySelectorAll("[data-shine]")];
    const at = all.indexOf(document.activeElement.closest("[data-shine]"));
    all[(at + step + all.length) % all.length]?.focus();
  });
  document.addEventListener("pointerdown", (e) => {
    if (shineMenu && !shineMenu.hidden && !e.target.closest(".settings__pick")) openShine(false);
  });

  // the sample: a real card, small, that the foil can be tried on; it tilts and sparkles as
  // one does, a click puts the foil on and off, and a right click turns it into another colour
  const sampleWrap = q("[data-sample]");
  const sampleCard = q("[data-sample-card]");
  const sample = sampleCard && sampleWrap ? tiltCard(sampleCard, sampleWrap) : null;
  sampleCard?.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const it = random?.();
    if (!it) return;
    sampleCard.style.setProperty("--c-color", it.hex);
    sampleCard.style.setProperty("--c-shade0", it.hex);
    sampleCard.style.setProperty("--c-shade1", it.hex);
    const row1 = sampleCard.querySelector(".swatchcard__row1");
    if (row1) {
      row1.innerHTML = `<i class="hex-label">HEX</i><span class="hex-value">${it.hex.replace(/^#/, "")}</span>`;
    }
    const row2 = sampleCard.querySelector(".swatchcard__row2");
    if (row2) row2.textContent = it.name;
  });

  // ---- opening and closing ---------------------------------------------------------------
  let isOpen = false;
  let timer = 0;

  function open() {
    if (isOpen) return;
    isOpen = true;
    clearTimeout(timer);
    sheet.hidden = false;
    setSwitch("online", isAlways());
    setSwitch("palette", isPaletteOff());
    setSwitch("search", isSearchOff());
    setSwitch("colorspace", isColorspaceOff());
    setSwitch("pipette", pipetteOff());
    setSwitch("save-pages", savePages());
    setSwitch("keep", keepOn());
    refreshCache();
    showDownload(true);
    sample?.want(kind);
    sample?.holo(kind);
    void sheet.offsetWidth;
    sheet.classList.add("is-open");
    returnTo?.setAttribute("aria-expanded", "true");
    x.focus({ preventScroll: true });
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    returnTo?.setAttribute("aria-expanded", "false");
    sheet.classList.remove("is-open");
    sample?.holo(null);
    clearInterval(downloadTimer);
    downloadTimer = 0;
    clearTimeout(timer);
    const done = () => {
      sheet.hidden = true;
    };
    if (reduceMotion) done();
    else timer = setTimeout(done, 220);
    returnTo?.focus?.({ preventScroll: true });
  }

  x?.addEventListener("click", close);
  sheet.addEventListener("keydown", (e) => {
    // the space behind stays still: its keys are its own
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      if (shineMenu && !shineMenu.hidden) {
        openShine(false);
        shineOpen.focus();
      } else close();
      return;
    }
    if (e.key !== "Tab") return;
    const items = [...sheet.querySelectorAll("button:not([disabled])")].filter((b) => b.offsetParent !== null);
    const first = items[0];
    const last = items.at(-1);
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  return { open, close, isOpen: () => isOpen };
}
