// A picture dragged onto the window, from anywhere on the machine: the very card a work has
// (the lightbox in detail.js), made once from the file and read only while it shows. Nothing
// is kept: no file is copied, and the next launch knows nothing of it.
import { paletteHTML } from "./art.js";
import { toast } from "./copy.js";
import { getList, hexToRgb, rgbToOklab, siteURL } from "./names.js";

const TYPES = new Set(["png", "jpg", "jpeg", "webp", "avif"]);
let wired = false;
let showing = null; // { card, url }

const invoke = () => globalThis.__TAURI_INTERNALS__?.invoke?.bind(globalThis.__TAURI_INTERNALS__);
const escapeHTML = (s) =>
  s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);

// the event plugin, as the api package uses it
function listen(event, handler) {
  const internals = globalThis.__TAURI_INTERNALS__;
  if (!internals?.transformCallback) return;
  const id = internals.transformCallback(handler);
  internals.invoke("plugin:event|listen", { event, target: { kind: "Any" }, handler: id }).catch(() => {});
}

const indicate = (on) => document.documentElement.classList.toggle("is-dropping", on);

// the closest name in the list, as the page does it
function nearest(data, hex) {
  const [L, a, b] = rgbToOklab(hexToRgb(hex));
  let best = null;
  let bd = Infinity;
  for (const it of data.items) {
    const d = (it.L - L) ** 2 + (it.a - a) ** 2 + (it.b - b) ** 2;
    if (d < bd) {
      bd = d;
      best = it.name;
    }
  }
  return best;
}

function closeCard() {
  if (!showing) return;
  const { card, url } = showing;
  showing = null;
  card.classList.add("is-out");
  setTimeout(() => {
    card.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}

// the picture's main colors, the algorithm the site runs on a work's picture: k-means in
// OKLab on a small drawing, each cluster with its share, the largest first
function paletteOf(bitmap) {
  const side = 96;
  const small = document.createElement("canvas");
  small.width = small.height = side;
  const ctx = small.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, side, side);
  const imageData = ctx.getImageData(0, 0, side, side);
  const worker = new Worker(new URL("./palette-worker.js", import.meta.url), { type: "module" });
  return new Promise((resolve) => {
    worker.onmessage = (e) => {
      worker.terminate();
      resolve(e.data || []);
    };
    worker.postMessage({ data: imageData.data }, [imageData.data.buffer]);
  });
}

async function show(path) {
  const name = path.split(/[\\/]/).pop() || "";
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  // anything but a picture is quietly ignored
  if (!TYPES.has(ext)) return;
  const call = invoke();
  if (!call) return;
  let bytes;
  try {
    bytes = await call("read_image", { path });
  } catch {
    return toast("Could not read the picture");
  }
  const blob = new Blob([bytes]);
  const bitmap = await createImageBitmap(blob).catch(() => null);
  if (!bitmap) return toast("Not a picture I can read");

  const palette = await paletteOf(bitmap);
  closeCard();
  const url = URL.createObjectURL(blob);
  const title = name.replace(/\.[^.]+$/, "");
  const folder = path.replace(/[\\/][^\\/]*$/, "") || path;
  const mb = bytes.byteLength / (1024 * 1024);
  const size = mb >= 1 ? `${mb.toFixed(1)} MB` : `${(mb * 1024).toFixed(0)} KB`;
  const meta = `${name} · ${size} · ${bitmap.width} × ${bitmap.height}`;
  // the card a work has, to the letter: the white mount round picture and plaque, the
  // palette hung on the mount's long edge (top when the picture is wider than tall, right
  // otherwise), Copy colors astride the mount's lower edge. Only the picture and the
  // colors are ours; the container is the site's own.
  const wide = bitmap.width > bitmap.height;
  // the biggest share is the one that hangs lower, as the page's own color does on a work
  const match = palette.reduce((a, b) => (b[1] > a[1] ? b : a), palette[0])?.[0] || "";
  const card = document.createElement("div");
  card.className = ["lightbox", "lightbox--import", wide && "lightbox--wide"].filter(Boolean).join(" ");
  card.innerHTML = `<button type="button" class="lightbox__backdrop" aria-label="Close"></button>
    <figure class="lightbox__figure">
      <span class="lightbox__mat"></span>
      <div class="lightbox__frame"><img src="${url}" alt="${escapeHTML(title)}" /></div>
      <figcaption class="small lightbox__info">
        <a class="lead lightbox__title" href="#">${escapeHTML(folder)}</a>
        <span class="lightbox__source">${escapeHTML(meta)}</span>
      </figcaption>
      ${palette.length ? `<button type="button" class="small lightbox__copy">Copy colors</button>` : ""}
      ${palette.length ? `<div class="lightbox__palette">${paletteHTML(palette, match)}</div>` : ""}
    </figure>`;
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "false");
  card.setAttribute("aria-label", "Imported picture");
  const pathLink = card.querySelector(".lightbox__title");
  pathLink.addEventListener("click", (e) => {
    e.preventDefault();
    call("show_in_folder", { path }).catch(() => {});
  });
  // where the card goes decides what stays above it: inside an open page, under the page's
  // corner tools (220) but over its content; inside the wall, under its bar; a page of its
  // own, the top layer
  const host =
    document.querySelector(".wall__page:not(.is-leaving)") || document.querySelector(".wall") || document.body;
  host.append(card);
  showing = { card, url };
  requestAnimationFrame(() => card.classList.add("is-in"));

  // outside, or Escape: it flies up and away
  card.querySelector(".lightbox__backdrop").addEventListener("click", closeCard);
  const onKey = (e) => {
    if (e.key !== "Escape") return;
    removeEventListener("keydown", onKey, true);
    closeCard();
  };
  addEventListener("keydown", onKey, true);

  // each swatch's closest name, as the lightbox gives it to a work's colors
  const data = await getList("default").catch(() => null);
  // a color's own page: the hash here, the color page from the wall
  const address = (hex) =>
    location.pathname.startsWith("/color/") ? `#${hex.slice(1)}` : siteURL(`color/#${hex.slice(1)}`);
  for (const a of card.querySelectorAll(".lightbox__palette .art__palette > a")) {
    const hex = a.getAttribute("aria-label");
    a.dataset.pinHex = hex;
    const name = data ? nearest(data, hex) : "";
    if (name) a.setAttribute("aria-label", `${name}, ${hex}`);
    a.href = address(hex);
    // the color goes behind it, the card goes away
    a.addEventListener("click", () => closeCard());
    a.insertAdjacentHTML(
      "beforeend",
      `<span class="art__square"><span class="small art__name" title="Copy ${hex}"><span>${escapeHTML(name || hex)}</span></span></span>`,
    );
    // the name itself copies; the swatch around it goes to the color
    a.querySelector(".art__name").addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      navigator.clipboard
        ?.writeText(hex)
        .then(() => toast(`Copied ${hex}`))
        .catch(() => {});
    });
  }
  card.querySelector(".lightbox__copy")?.addEventListener("click", (e) => {
    const button = e.currentTarget;
    navigator.clipboard
      ?.writeText(palette.map(([hex]) => hex).join(" "))
      .then(() => (button.textContent = "Copied"))
      .catch(() => {});
  });
  bitmap.close?.();
}

export function wireImageDrop() {
  if (wired || !invoke()) return;
  wired = true;
  if (!document.querySelector(".drop-veil")) {
    const veil = document.createElement("div");
    veil.className = "drop-veil";
    veil.innerHTML = "<span>Drop the picture</span>";
    document.body.append(veil);
  }
  listen("tauri://drag-enter", () => indicate(true));
  listen("tauri://drag-over", () => indicate(true));
  listen("tauri://drag-leave", () => indicate(false));
  listen("tauri://drag-drop", (e) => {
    indicate(false);
    const path = e?.payload?.paths?.[0];
    if (path) show(path);
  });
}
