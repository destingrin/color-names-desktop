// Every link out of the app goes to the system browser, however it was made
// (target="_blank" included), so the window never leaves the app. In a plain browser the
// links are left as they are.
let wired = false;

export function wireExternalLinks() {
  if (wired) return;
  if (!globalThis.__TAURI_INTERNALS__?.invoke) return;
  wired = true;
  document.addEventListener(
    "click",
    (e) => {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!a) return;
      let url;
      try {
        url = new URL(a.getAttribute("href"), location.href);
      } catch {
        return;
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") return;
      if (url.origin === location.origin) return;
      e.preventDefault();
      e.stopPropagation();
      globalThis.__TAURI_INTERNALS__.invoke("open_external", { url: url.href }).catch(() => {});
    },
    true,
  );
}
