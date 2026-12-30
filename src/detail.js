import { converter, formatHex, wcagLuminance } from "culori";
import ColorDescription from "color-description";
import {
  hexToRgb,
  rgbToOklab,
  normalizeHex,
  loadedList,
  getList,
  siteURL,
  cardPlace,
  showVersion,
  slugsOf,
  tidySenses,
} from "./names.js";
import { FORMATS, cmykOf } from "./formats.js";
import { screenViz, printViz, lightViz } from "./mix-viz.js";
import { lookupName, lookupPictures, isWhole, baseTitle } from "./lookup.js";
import { paletteHTML, ART_COUNT, MEDIA, MUSEUMS, isNature } from "./art.js";
import { rampOf, complementHex } from "./ramp.js";
import { harmonyRows } from "./harmonies.js";
import parrot from "./favicon.svg?raw";
import { localPixel, pixelAtlas, pixelCards, pixelMode, pixelTile, withPixel } from "./pixel-mode.js";
import { chapterRail } from "./chapters.js";
import { OFFLINE } from "./offline.js";
import { initHexCopy, markHex, toast } from "./copy.js";
import { initDock } from "./dock.js";
import { initKeys } from "./keys.js";
import { initPipette } from "./pipette.js";
import { initOnline, isOnline, onOnline, onlineFailed } from "./online.js";
import { keepPage, keptPage } from "./save-pages.js";
import { wireExternalLinks } from "./external-links.js";
import { wireImageDrop } from "./image-drop.js";

import { tiltCard } from "./tilt.js";
import { between } from "./adopter.js";

const toLab = converter("lab");

const escapeHTML = (s) =>
  String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);

function shade(hex, amount) {
  const lab = toLab(hex);
  return formatHex({ ...lab, l: Math.max(0, Math.min(100, lab.l + amount)) });
}

function closestAny(data, hex, avoid = null) {
  const [L, a, b] = rgbToOklab(hexToRgb(hex));
  let best = null;
  let bd = Infinity;
  for (const it of data.items) {
    if (avoid?.has(it.name)) continue;
    const d = (it.L - L) ** 2 + (it.a - a) ** 2 + (it.b - b) ** 2;
    if (d < bd) {
      bd = d;
      best = it;
    }
  }
  return { item: best, distance: Math.sqrt(bd) };
}

function neighbors(data, hex, count = 12) {
  const [L, a, b] = rgbToOklab(hexToRgb(hex));
  return data.items
    .filter((it) => it.hex !== hex)
    .map((it) => ({ it, d: (it.L - L) ** 2 + (it.a - a) ** 2 + (it.b - b) ** 2 }))
    .sort((x, y) => x.d - y.d)
    .slice(0, count)
    .map(({ it }) => it);
}

function playButton(term, src) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "play";
  btn.setAttribute("aria-label", `Play how “${term}” sounds`);
  const audio = new Audio(src);
  const set = (playing) => btn.classList.toggle("play--playing", playing);
  btn.addEventListener("click", () => {
    if (audio.paused) {
      audio.currentTime = 0;
      audio.play().catch(() => set(false));
    } else {
      audio.pause();
    }
  });
  audio.addEventListener("play", () => set(true));
  audio.addEventListener("pause", () => set(false));
  audio.addEventListener("ended", () => set(false));
  return btn;
}

function addPronunciations(root, entries, sounds, title) {
  const probe = document.createElement("audio");
  for (const e of entries) {
    const src = (sounds[e.term] || []).find((s) => s.type && probe.canPlayType(s.type))?.src;
    const head = title && isWhole(entries) ? title : root.querySelector(`[data-term="${CSS.escape(e.term)}"]`);
    if (src) head?.append(playButton(e.term, src));
  }
}

const dictionaryHTML = (entries) =>
  `<div class="dictionary dictionary--whole">` +
  entries.map((e) => `<div class="dictionary__entry">${sensesHTML(e, "lead")}</div>`).join("") +
  `</div>`;

const blocksHTML = (blocks) =>
  blocks
    .map((b) =>
      b.items ? `<ul>${b.items.map((i) => `<li>${escapeHTML(i)}</li>`).join("")}</ul>` : `<p>${escapeHTML(b.text)}</p>`,
    )
    .join("");

const slugMaps = new WeakMap();
function slugFor(data, name) {
  if (!slugMaps.has(data)) slugMaps.set(data, slugsOf(data.items));
  return slugMaps.get(data).get(name);
}

// the original site's page for a color: a page of its own links there, this offline copy included
const LIVE = "https://names.color.pizza/";
const liveColorURL = (slug) => new URL(`color/${slug}/`, LIVE);

const COPY = /<script type="application\/json" id="color-data">([\s\S]*?)<\/script>/;
const builtPage = (() => {
  try {
    return JSON.parse(document.getElementById("color-data")?.textContent || "null");
  } catch {
    return null;
  }
})();

// media may come over the network: on the site itself, or with the online mode on
const mediaOn = () => !OFFLINE || isOnline();

const withoutMedia = (copy) => ({
  ...copy,
  list: null,
  looked: { ...copy.looked, images: [], sounds: {} },
});

// the local copy first: the site fills what it lacks, never over what is here
function mergeCopies(local, live) {
  if (!local) return live;
  if (!live) return local;
  const looked = { ...live.looked, ...local.looked };
  for (const k of ["images", "sounds", "pictures"]) {
    const mine = local.looked?.[k];
    const has = Array.isArray(mine) ? mine.length > 0 : mine && Object.keys(mine).length > 0;
    if (!has && live.looked?.[k]) looked[k] = live.looked[k];
  }
  return { ...live, ...local, looked };
}

async function savedLookup(name, slug) {
  if (builtPage?.name === name) return builtPage;
  if (!slug) return null;
  // the app carries every page's own JSON: it reads it from its files, no request leaves
  const local = await readPage(name, slug);
  let live = null;
  if (isOnline()) {
    live = await copyAt(`https://names.color.pizza/color/${slug}/`, name);
    if (!live) onlineFailed();
  }
  const copy = mergeCopies(local, live);
  if (copy) return mediaOn() ? copy : withoutMedia(copy);
  if (OFFLINE) return null;
  const page = await copyAt(siteURL(`color/${slug}/`), name);
  // dev builds no pages: the live site's, its art lists through the local /media (vite.config.js)
  if (page || !import.meta.env.DEV) return page;
  const dev = await copyAt(`https://names.color.pizza/color/${slug}/`, name);
  return dev?.list ? { ...dev, list: dev.list.replace(MEDIA, "/media") } : dev;
}

// the page's JSON travels in shards of three letters of slug, one file read when a page
// opens; the last shard stays in memory, since a page's neighbours come from around it
let shardKey = null;
let shard = null;
async function readPage(name, slug) {
  const key = slug.slice(0, 3);
  if (key !== shardKey) {
    shardKey = key;
    try {
      const res = await fetch(siteURL(`color-data/shard-${key}.json`));
      shard = res.ok ? await res.json() : {};
    } catch {
      shard = {};
    }
  }
  const copy = shard?.[slug];
  return copy?.name === name ? copy : null;
}

async function copyAt(url, name) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = (await res.text()).match(COPY)?.[1];
    const copy = json && JSON.parse(json);
    return copy?.name === name ? copy : null;
  } catch {
    return null;
  }
}

const page = {};
let current = null;

const formatsHTML = (hex) =>
  Object.entries(FORMATS)
    .filter(([key]) => key !== "hex")
    .map(([, f]) => {
      const value = escapeHTML(f.fn(hex));
      return `<div><dt class="label">${f.label}</dt>
        <dd><button type="button" class="color-specs__copy" data-copy="${value}"
          title="Copy ${f.label}">${value}</button></dd></div>`;
    })
    .join("");

// the dataset is written from a western perspective: associations ("often"), not facts
function wordsHTML(lore) {
  return [
    ["Often means", lore.meanings],
    ["Can make you", lore.effects],
    ["Fits", lore.usage],
  ]
    .filter(([, words]) => words?.length)
    .map(([title, words]) => {
      const w = words.slice(0, 8);
      const said = w.length > 1 ? `${w.slice(0, -1).join(", ")} and ${w.at(-1)}` : w[0];
      return `<div>
        <dt class="label">${title}</dt>
        <dd>${escapeHTML(said)}</dd>
      </div>`;
    })
    .join("");
}

function wordsTitle(lore) {
  const [noun] = lore.nouns;
  const top = lore.meanings.slice(0, 3);
  if (!noun || !top.length) return "What it can say.";
  const list = top.length > 1 ? `${top.slice(0, -1).join(", ")} and ${top.at(-1)}` : top[0];
  return `${noun[0].toUpperCase()}${noun.slice(1)} often stands for ${list}.`;
}

let added = null;
async function addedOn(name) {
  added ??= fetch(siteURL("added.json"))
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  const data = await added;
  const at = data?.names?.[name];
  if (at == null) return null;
  const [hash, day, by, github] = data.commits[at];
  const date = new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
  return { hash, date, by, github };
}

function cardVars(hex) {
  const dark = wcagLuminance(hex) < 0.5;
  return {
    "--c-color": hex,
    "--c-shade0": shade(hex, dark ? 25 : -25),
    "--c-shade1": shade(hex, dark ? 12 : -12),
  };
}

const cardStyle = (hex) =>
  Object.entries(cardVars(hex))
    .map(([k, v]) => `${k}:${v}`)
    .join(";");

const neighborsHTML = (items, data) =>
  items
    .map(
      // offline there are no per-name pages: a neighbor is this page's own hash
      (it, i) => {
        // a harmony card shows the hex of the algorithm's own step and the nearest name beside
        // it; the other cards are the named color itself, and both are the color of the card
        const h = it.trueHex || it.hex;
        return `<a class="neighbor" data-pin-hex="${h}" style="--rnd:${between(-1, 1).toFixed(2)}" href="${
          import.meta.env.PROD && !OFFLINE ? siteURL(`color/${slugFor(data, it.name)}/`) : `#${h.slice(1)}`
        }" aria-label="${it.approx ? "nearest named color: " : ""}${escapeHTML(it.name)}, ${h}">
        <div class="swatchcard" data-slug="${slugFor(data, it.name)}" style="${cardStyle(h)};--anim-appear-delay:${i * 75}ms">
          <div class="swatchcard__upper">
            <i class="swatchcard__swatch" aria-hidden="true">
              <i class="swatchcard__shade"></i><i class="swatchcard__shade"></i><i class="swatchcard__shade"></i>
            </i>
          </div>
          <div class="swatchcard__label">
            <div class="swatchcard__info">
              <span class="swatchcard__row1" data-hex="${h}" data-format="hex" data-copy="${h.slice(1)}" title="Copy ${h.slice(1)} · right-click for RGB"><i class="hex-label">HEX</i><span class="hex-value">${h.slice(1)}</span></span>
              <span class="swatchcard__row2">${
                it.approx ? `<i class="swatchcard__approx" title="Nearest named color">≈</i>` : ""
              }${escapeHTML(it.name)}</span>
            </div>
          </div>
        </div>
      </a>`;
      },
    )
    .join("");

// each step as the named color nearest to it, which its card opens: the same color on both
const named = (data, steps) => steps.map((step) => closestAny(data, step).item);

// the nearest name not already in the row: two steps of one harmony can land on the same name
// twice, and each card keeps the step's own hex, the name only marked as the nearest to it
const namedNear = (data, steps) => {
  const used = new Set();
  return steps.map((step) => {
    const { item } = closestAny(data, step, used);
    used.add(item.name);
    return { ...item, approx: true, trueHex: step };
  });
};

let neighborWatch = null;
function revealNeighbors() {
  neighborWatch?.disconnect();
  neighborWatch = new IntersectionObserver(
    (entries) => {
      for (const e of entries.filter((e) => e.isIntersecting)) {
        neighborWatch.unobserve(e.target);
        e.target.querySelectorAll(".swatchcard").forEach((card) => card.classList.add("swatchcard--visible"));
      }
    },
    { threshold: 0.2 },
  );
  // every grid of cards on the page, each on its own: a tall container would never be a fifth in view
  page.root.querySelectorAll(".neighbors").forEach((grid) => neighborWatch.observe(grid));
}

const capital = (t) => t[0].toUpperCase() + t.slice(1);

// type: the senses' class, as they show; none, body text
const sensesHTML = (word, type = "") =>
  word.parts
    .map(
      (p) => `<p class="label">${escapeHTML(p.part)}</p>
        <ol class="${type ? `${type} ` : ""}dictionary__senses">${tidySenses(p.definitions)
          .map((d) => `<li><span>${escapeHTML(d)}</span></li>`)
          .join("")}</ol>`,
    )
    .join("") +
  `<a class="label dictionary__source" href="${escapeHTML(word.link)}" target="_blank" rel="noopener">Wiktionary</a>`;

function indexHTML(words, entries) {
  const wordFor = new Map(words.map((w) => [w.term.toLowerCase(), w]));
  const placed = new Set();
  const block = (title, term, word, image, article) => `<article class="wiki-index__row">
      <h3 class="title title--sub" data-chapter="${escapeHTML(title)}" data-sub${term ? ` data-term="${escapeHTML(term)}"` : ""}><span>${escapeHTML(title)}</span></h3>
      ${word ? `<div class="wiki-index__words">${sensesHTML(word, "small")}</div>` : ""}
      ${
        article
          ? `<div class="wiki-index__body">
        ${image ? `<img class="wiki-index__picture" src="${escapeHTML(image)}" alt="" loading="lazy" />` : ""}
        <div class="wiki-index__text">${article}</div>
      </div>`
          : ""
      }
    </article>`;
  const rows = entries.map((e) => {
    const word = wordFor.get(baseTitle(e.title));
    const mine = word && !placed.has(word) ? word : null;
    if (mine) placed.add(mine);
    const opening = e.blocks.find((b) => b.text) || e.blocks[0];
    return block(
      e.title,
      mine?.term,
      mine,
      e.image,
      (opening ? blocksHTML([opening]) : "") +
        (e.link
          ? `<a class="label" href="${escapeHTML(e.link)}" target="_blank" rel="noopener">Read on Wikipedia</a>`
          : ""),
    );
  });
  for (const word of words) {
    if (placed.has(word)) continue;
    rows.push(block(capital(word.term), word.term, word, null, ""));
  }
  return rows.length ? `<div class="wiki-index">${rows.join("")}</div>` : "";
}

async function copy(text, btn, done) {
  try {
    await navigator.clipboard.writeText(text);
    const was = btn.textContent;
    btn.textContent = done;
    setTimeout(() => (btn.textContent = was), 1500);
  } catch {
    // clipboard blocked
  }
}

// counts only visible slides, so a hidden one never puts two alike side by side
// every slide counts, hidden ones too: a page whose pictures are empty must not turn the
// others' black and white around
function alternate() {
  [...page.root.querySelectorAll("[data-slide]")].forEach((el, i) =>
    el.classList.toggle("slide--invert", i % 2 === 0),
  );
}

// a long name smaller till it fits, but not below a title's size or so: a word longer than that
// (Supercalifragilisticexpialidocious) breaks over lines instead (CSS)
function fitTitle() {
  const el = page.name;
  el.style.fontSize = "";
  el.classList.remove("is-breaking");
  const fit = () => {
    el.classList.remove("is-breaking");
    let size = parseFloat(getComputedStyle(el).fontSize);
    const least = size * 0.45;
    for (let k = 0; k < 30 && el.scrollWidth > el.clientWidth + 1 && size * 0.94 >= least; k++) {
      size *= 0.94;
      el.style.fontSize = `${size}px`;
    }
    el.classList.toggle("is-breaking", el.scrollWidth > el.clientWidth + 1);
  };
  fit();
  document.fonts?.ready.then(() => {
    el.style.fontSize = "";
    fit();
  });
}

function placeCard(place = cardPlace()) {
  page.place.style.setProperty("--x", place.x.toFixed(3));
  page.place.style.setProperty("--y", place.y.toFixed(3));
  page.place.style.setProperty("--r", `${place.r.toFixed(1)}deg`);
  page.place.classList.add("is-placed");
}

// what Wikipedia and Wiktionary say; a page built for the name has it already
function showMeaning(name, { definitions = [], entries = [], sounds = [] }) {
  if (!definitions.length && !entries.length) return false;
  page.meaningTitle.textContent = name;
  const whole = isWhole(definitions) && !entries.some((e) => baseTitle(e.title) === definitions[0].term.toLowerCase());
  // the wiki's rows have titles of their own: the color's name isn't said again over them
  page.meaningTitle.hidden = !whole;
  page.dictionary.innerHTML = whole ? dictionaryHTML(definitions) : "";
  page.wiki.innerHTML = indexHTML(whole ? [] : definitions, entries);
  addPronunciations(whole ? page.dictionary : page.wiki, definitions, sounds, whole ? page.meaningTitle : null);
  page.meaningSlide.hidden = false;
  alternate();
  return true;
}

async function render(hex) {
  const { card } = page;
  // a link to one of its parts goes there (anchors), not to the top
  if (!sectionOf(page.root)) (page.embedded ? page.root : window).scrollTo(0, 0);

  // restart the entrance from its first frame (forced reflow)
  card.classList.add("swatchcard--reset");
  card.classList.remove("swatchcard--visible");
  void card.offsetWidth;
  card.classList.remove("swatchcard--reset");
  for (const [k, v] of Object.entries(cardVars(hex))) card.style.setProperty(k, v);
  const glow = wcagLuminance(hex);
  card.dataset.tone = glow > 0.8 ? "light" : glow < 0.04 ? "dark" : "mid";
  // handed over from the wall: show it at once where it landed, so the page change doesn't show
  let handoff = null;
  try {
    handoff = JSON.parse(sessionStorage.getItem("card-handoff"));
    sessionStorage.removeItem("card-handoff");
  } catch {}
  const handedOver = handoff?.hex === hex;
  // from another color's page the card came whole and stays as it is; from the wall in pixel
  // art only its drawing came, and the card builds up under it
  const whole = handedOver && !!handoff.whole;
  // a fresh open (from the wall, from another colour, a link) starts the card over; a second
  // render of the same colour (the address settling) keeps what it has
  const fresh = handedOver || current?.hex !== hex;
  if (fresh) {
    card.querySelectorAll(".swatchcard__pixel").forEach((el) => el.remove());
    placeCard(handedOver && handoff.place ? handoff.place : undefined);
  }
  // the drawing may be there already: the script after the card sets a handed-over card up
  // before the page's first frame (color/index.html)
  if (handedOver && handoff.pixel && !card.querySelector(".swatchcard__pixel--now")) {
    // the drawing as the store has it: the very one the card in flight wore, so nothing is
    // drawn a second time under it
    const src = (await localPixel(handoff.pixel.src)) || handoff.pixel.src;
    const img = Object.assign(document.createElement("img"), {
      className: "swatchcard__pixel swatchcard__pixel--now",
      src,
      alt: "",
    });
    img.dataset.slug = handoff.pixel.slug;
    card.querySelector(".swatchcard__upper").append(img);
  }
  // handed over, the card is there at once with its label, as in quad: the sprite is only a
  // layer over it, and nothing is built up again
  if (handedOver) card.classList.add("swatchcard--reset", "swatchcard--visible");
  // the page it left had its scrollbar: this one keeps it, so it doesn't change width
  document.documentElement.classList.toggle("is-passed-on", whole);
  // the text comes in once its description is there, so it doesn't move after: handed over
  // from the wall, or come from another color's page, where the description is still loading
  if (handedOver || builtPage?.hex !== hex) {
    clearTimeout(arriving);
    document.documentElement.classList.add("is-arriving");
    page.rail?.replay();
    arriving = setTimeout(arrive, 1000);
  }
  // the name as soon as it's known: handed over, this page's own, or from the list loaded before
  let known = handedOver ? handoff.name : builtPage?.hex === hex ? builtPage.name : "";
  let approx = false;
  const loaded = !known && loadedList("default");
  if (loaded) {
    const exact = loaded.byHex.get(hex);
    known = (exact || closestAny(loaded, hex).item).name;
    approx = !exact;
  } else if (!known && builtPage && !page.embedded) {
    // an unnamed color is sent to its closest name's page
    known = builtPage.name;
    approx = true;
  }
  current = { hex };
  // the page's own card is this color: a right click anywhere on it pins it, as on the wall
  page.place.dataset.pinHex = hex;
  // markHex writes the card's own text (HEX and the digits), so no hash is ever shown here
  markHex(page.value, hex);
  page.cardName.textContent = known && approx ? `≈ ${known}` : known;
  page.name.textContent = known || hex;
  fitTitle();
  // a page built for this color keeps the description it came with, and its line of stats is
  // laid out now: both would otherwise wait for the whole list, and the hero jump when they came
  const built = builtPage?.hex === hex;
  if (!built) page.intro.replaceChildren();
  const createdLine = document.createElement("span");
  const hexLine = Object.assign(document.createElement("span"), { textContent: hex });
  markHex(hexLine, hex, { fixed: true });
  page.stats.replaceChildren(hexLine, createdLine);
  page.formats.innerHTML = formatsHTML(hex);
  // the fill's big hex is the page's address: the hash, and markHex alone writes it
  markHex(page.fillHex, hex, { fixed: true });
  page.fill.style.setProperty("--fill", hex);
  page.colophon.style.setProperty("--fill", hex);
  page.colophonColor.textContent = known ? `${known} · ${hex}` : hex;
  // colors the scrollbar
  (page.embedded ? page.root : document.documentElement).style.setProperty("--page-color", hex);
  page.ink.replaceChildren();
  page.mix.replaceChildren();
  page.about.replaceChildren();
  page.neighbors.replaceChildren();
  page.complements.replaceChildren();
  page.ramp.replaceChildren();
  page.harmonies.replaceChildren();
  page.dictionary.replaceChildren();
  page.wiki.replaceChildren();
  gallery = [];
  closePicture(true);
  page.art.replaceChildren();
  // the sections stay where they are while they fill, and go only once they turn out empty;
  // a page built for this color already left out the ones it knew were empty
  for (const slide of [page.harmoniesSlide, page.neighborsSlide, page.wordsSlide, page.meaningSlide, page.artSlide]) {
    if (!built) slide.hidden = false;
    slide.classList.add("is-filling");
  }
  artWaiting = { hex, sources: 3 };
  alternate();
  document.title = known ? `${known}: ${hex} — Color Names` : `${hex} — Color Names`;
  document.querySelector('link[rel="icon"]').href =
    `data:image/svg+xml,${encodeURIComponent(parrot.replace(/fill="(?!#fff")[^"]*"/g, `fill="${hex}"`))}`;

  const lore = new ColorDescription(hex);
  const mix = lore.percentageWords();

  const early = builtPage?.hex === hex && builtPage.looked ? showMeaning(builtPage.name, builtPage.looked) : false;
  if (early) filled(page.meaningSlide, true);

  const data = await getList("default");
  if (current?.hex !== hex) return; // a newer color took over
  const exact = data.byHex.get(hex);
  // link previews and search engines only see a named color's own page
  if (exact && import.meta.env.PROD && !OFFLINE && !page.embedded && builtPage?.hex !== hex) {
    if (handedOver) sessionStorage.setItem("card-handoff", JSON.stringify(handoff));
    location.replace(withPixel(siteURL(`color/${slugFor(data, exact.name)}/`)));
    return;
  }
  // a page built for this very color knows its name, even before the API's list has it, and
  // over the list's old one when the color was renamed since its release
  const ownPage = builtPage?.hex === hex ? { name: builtPage.name, hex } : null;
  const near = ownPage || exact || closestAny(data, hex).item;
  if (!exact && !ownPage && import.meta.env.PROD && !OFFLINE && !page.embedded && builtPage?.name !== near.name) {
    location.replace(withPixel(`${siteURL(`color/${slugFor(data, near.name)}/`)}#${hex.slice(1)}`));
    return;
  }
  if (!page.embedded) history.replaceState(history.state, "", withPixel(location.href));
  current.name = near.name;

  page.cardName.textContent = exact || ownPage ? near.name : `≈ ${near.name}`;
  page.name.textContent = near.name;
  page.colophonColor.textContent = `${near.name} · ${hex}`;
  fitTitle();
  document.title = `${near.name}: ${hex} — Color Names`;

  const [noun, alt] = lore.nouns;
  const adjective = /^(black|white)$/.test(noun) ? "" : lore.descriptiveWords[0]; // no "very dark black"
  const kind = [adjective, noun].filter(Boolean).join(" ");
  const article = /^[aeiou]/i.test(kind) ? "an" : "a";
  const lines = [
    kind && `${near.name} is ${article} ${kind}${alt ? `, close to ${alt}` : ""}.`,
    `It can be described as ${lore.getDescriptiveList(false, 4)}.`,
  ].filter(Boolean);
  const leads = (texts) =>
    texts.map((t) => Object.assign(document.createElement("p"), { className: "lead inset", textContent: t }));
  const describe = (said) => {
    page.intro.replaceChildren(...leads(said ? [said] : lines));
    if (arriving) arrive();
  };
  if (builtPage?.name === current.name) describe(builtPage.description);

  // "by" is only set when someone other than the list's maintainer added it
  addedOn(current.name).then((added) => {
    if (!added || current?.hex !== hex) return;
    const link = (href, text, title) =>
      Object.assign(document.createElement("a"), {
        href,
        textContent: text,
        title,
        target: "_blank",
        rel: "noopener",
      });
    const line = createdLine;
    line.append(
      link(`https://github.com/meodai/color-names/commit/${added.hash}`, `Added ${added.date}`, `Commit ${added.hash}`),
    );
    if (added.by) {
      line.append(" by ");
      line.append(
        added.github ? link(`https://github.com/${added.github}`, added.by, `@${added.github} on GitHub`) : added.by,
      );
    }
  });

  const ink = lore.bestContrast === "white" ? "#fff" : "#000";
  // over the page's color, as its adopt button is when pointed at
  (page.embedded ? page.root : document.documentElement).style.setProperty("--page-ink", ink);
  page.fill.style.setProperty("--fill-ink", ink);
  page.colophon.style.setProperty("--fill-ink", ink);
  page.ink.replaceChildren(
    ...leads([...lines, `Set in ${lore.bestContrast}, because ${lore.bestContrast} reads best on it.`]),
  );
  const print = lore.percentageWords("cmyk");
  const light = lore.temperatureWords;
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const cmyk = cmykOf(hex);
  page.mix.innerHTML = [
    ["On screen", `${mix[0]} red, ${mix[1]} green and ${mix[2]} blue`, screenViz([r, g, b])],
    ["In print", `${print[0]} cyan, ${print[1]} magenta, ${print[2]} yellow and ${print[3]} black`, printViz(cmyk)],
    [
      "As light",
      `about ${light.value.toLocaleString("en-US")} K, ${light.descriptive.join(", ")}`,
      lightViz(light.value),
    ],
  ]
    .map(
      ([label, v, viz]) =>
        `<div class="color-specs__pair"><dt class="label color-specs__mix"><span>${label}</span>${viz}</dt><dd>${escapeHTML(v)}</dd></div>`,
    )
    .join("");

  // a paragraph for each color it's near: the color it's about in bold, so two read as two
  const about = new RegExp(`\\b(${lore.nouns.join("|")})\\b`, "i");
  page.about.innerHTML = lore.description
    .map((t) => `<p>${lore.nouns.length ? escapeHTML(t).replace(about, "<strong>$1</strong>") : escapeHTML(t)}</p>`)
    .join("");
  page.wordsTitle.textContent = wordsTitle(lore);
  page.words.innerHTML = wordsHTML(lore);
  const ownSlugNow = slugFor(data, current.name);
  const saved = savedLookup(current.name, ownSlugNow);
  // the written description, or the made-up one if it's slow or missing: once, so the hero doesn't jump
  if (builtPage?.name !== current.name) {
    const late = setTimeout(() => current?.hex === hex && describe(null), 800);
    saved.then((c) => {
      clearTimeout(late);
      if (current?.hex !== hex) return;
      if (c?.description) describe(c.description);
      else if (!page.intro.childElementCount) describe(null);
    });
  }
  const nearest = neighbors(data, hex);
  artNeighbors = nearest.map((it) => ({
    kind: "neighbor",
    ratio: CARD_RATIO,
    html: neighborsHTML([it], data),
  }));
  showPictures(hex, [current.name, lore.nouns[0]], saved);
  showArt(hex, saved);
  page.neighbors.innerHTML = neighborsHTML(nearest, data);
  page.complements.innerHTML = neighborsHTML(named(data, rampOf(complementHex(hex))), data);
  page.ramp.innerHTML = neighborsHTML(named(data, rampOf(hex)), data);
  // the wheel's harmonies: each a row of six named colors, the nearest to the harmony's steps
  // and marked as approximations of them
  page.harmonies.innerHTML = harmonyRows(hex)
    .map(
      (row) => `<h2 class="title title--sub harmony-title" data-sub data-chapter="${row.chapter}"><span>${row.title}</span><sup class="harmony-mark">${row.icon}</sup></h2>
        <div class="neighbors neighbors--harmony">${neighborsHTML(namedNear(data, row.steps), data)}</div>`,
    )
    .join("");
  card.dataset.slug = slugFor(data, current.name);
  // the drawing is made only on a fresh open: a settling render leaves the one it has
  if (pixelMode() && !handedOver && fresh) revealOnCard(card);
  pixelCards(page.root);
  revealNeighbors();
  filled(page.wordsSlide, !!page.words.innerHTML.trim());
  filled(page.neighborsSlide, true);
  filled(page.harmoniesSlide, !!page.harmonies.innerHTML.trim());

  // shared as its page, never with the address's #hex: also a name too new for the list
  // a color picked from the screen has no page of its own: the nearest name's page is shared
  const ownSlug = ownPage ? builtPage.slug : slugFor(data, current.name);
  const own = ownSlug ? liveColorURL(ownSlug) : new URL(`color/#${hex.slice(1)}`, LIVE);
  page.pageLink.href = own.href;
  page.pageLink.textContent = `${own.host}${own.pathname}${own.hash}`;
  page.outro.textContent = "Use it, share it.";
  alternate();

  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      card.classList.remove("swatchcard--reset");
      card.classList.add("swatchcard--visible");
      // the card is there now: a copy flying over it can go
      window.dispatchEvent(new Event("cardshown"));
    }),
  );

  const looked = (await saved)?.looked || (!mediaOn() ? {} : await lookupName(current.name));
  if (current?.hex !== hex) return;
  if (!early) filled(page.meaningSlide, showMeaning(current.name, looked));
  const images = mediaOn() ? looked.images || [] : [];
  addToGallery(
    hex,
    images.map((img) => ({
      kind: "wiki",
      image: img.src,
      srcset: img.srcset,
      ratio: img.ratio,
      title: img.alt,
      by: "On Wikipedia",
      credit: img.credit,
      palette: img.palette,
      link: img.link,
    })),
  );
  artSourceDone(hex);
}

async function showPictures(hex, terms, saved) {
  const pictures = mediaOn()
    ? await Promise.resolve((await saved)?.looked?.pictures ?? lookupPictures(hex, terms)).catch(() => [])
    : [];
  if (current?.hex !== hex) return;
  artSourceDone(hex);
  if (!pictures.length) return;
  addToGallery(
    hex,
    pictures.map((p) => ({
      kind: "picture",
      image: p.image,
      ratio: p.ratio,
      title: p.title,
      by: `${Math.round(p.share * 100)}% close to ${hex}, on Wikimedia Commons`,
      share: p.share,
      credit: p.credit,
      palette: p.palette,
      link: p.link,
    })),
  );
}

// a section has its content, or hasn't and goes
function filled(slide, has) {
  slide.classList.remove("is-filling");
  if (slide.hidden === !has) return;
  slide.hidden = !has;
  alternate();
}

// the art strip waits for its three sources (Wikipedia's pictures, Commons, the art list)
// and goes only if none of them brought anything
let artWaiting = null;
function artSourceDone(hex) {
  if (artWaiting?.hex !== hex || --artWaiting.sources > 0) return;
  artWaiting = null;
  // with the online mode on, pictures may still be on their way: the strip stays
  if (!gallery.length && !mediaOn()) filled(page.artSlide, false);
}

// the art list sits on media.color.pizza, out of a webview's reach by origin: the app's own
// window reads it through Rust (main.rs fetch_media), a browser fetches it directly. With the
// settings' Save loaded pages info on, the list is kept under its address and used again when
// the address cannot be read.
async function artList(url) {
  const invoke = globalThis.__TAURI_INTERNALS__?.invoke?.bind(globalThis.__TAURI_INTERNALS__);
  try {
    const text = invoke ? await invoke("fetch_media", { url }) : await (await fetch(url)).text();
    await keepPage(url, text);
    return JSON.parse(text);
  } catch (error) {
    const kept = await keptPage(url);
    if (kept) return JSON.parse(kept);
    throw error;
  }
}

async function showArt(hex, saved) {
  const copy = await saved;
  const list = copy?.list;
  let art = [];
  try {
    if (list && mediaOn()) art = await artList(new URL(list, location.href).href);
  } catch {}
  if (current?.hex === hex) setTimeout(() => artSourceDone(hex));
  addToGallery(
    hex,
    art.map((w) => ({
      kind: "art",
      image: w.image,
      ratio: w.ratio,
      title: w.title,
      by: [w.artist, w.kind, w.date, w.source && `via ${w.source}`].filter(Boolean).join(", "),
      link: w.url,
      palette: w.palette,
      color: w.color,
      share: w.share,
      work: w,
    })),
  );
}

// in pixel art the color's own card draws its picture pixel by pixel, unless it came along
// from the wall or another color's page, its drawing already on it
async function revealOnCard(card) {
  const { slug } = card.dataset;
  const upper = card.querySelector(".swatchcard__upper");
  upper.querySelector(".swatchcard__pixel")?.remove();
  // there before pixelCards() looks, so it leaves this card be
  const canvas = Object.assign(document.createElement("canvas"), {
    className: "swatchcard__pixel swatchcard__pixel--now",
  });
  canvas.dataset.slug = slug;
  upper.append(canvas);
  const a = await pixelAtlas().catch(() => null);
  const i = a?.slot.get(slug);
  const img = new Image();
  if (i !== undefined) {
    const src = await pixelTile(a, i);
    if (src) img.src = src;
  }
  const drawn =
    i !== undefined &&
    (await img.decode().then(
      () => true,
      () => false,
    ));
  if (!canvas.isConnected) return;
  if (!drawn) {
    canvas.remove();
    return pixelCards(card.parentElement);
  }
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  revealPixels(img, canvas, card);
}

// once the card is in, the art comes up pixel by pixel from the bottom, each row a little
// ragged; at once for those who'd rather not see things move
const REVEAL_MS = 900;
const REVEAL_RAGGED = 160;
function revealPixels(img, canvas, card) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext("2d");
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return ctx.drawImage(img, 0, 0);
  const due = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++)
      due[y * w + x] = ((h - 1 - y) / (h - 1)) * (REVEAL_MS - REVEAL_RAGGED) + Math.random() * REVEAL_RAGGED;
  }
  const order = [...due.keys()].sort((a, b) => due[a] - due[b]);
  let next = 0;
  let start = 0;
  const step = (time) => {
    start ||= time;
    for (; next < order.length && due[order[next]] <= time - start; next++) {
      const i = order[next];
      ctx.drawImage(img, i % w, (i / w) | 0, 1, 1, i % w, (i / w) | 0, 1, 1);
    }
    if (next < order.length && canvas.isConnected) requestAnimationFrame(step);
  };
  // after the card's own entrance, as the picture used to fade in
  const wait = () =>
    card?.classList.contains("swatchcard--visible")
      ? setTimeout(() => requestAnimationFrame(step), 300)
      : requestAnimationFrame(wait);
  wait();
}

let gallery = [];
// the neighbors' cards, sprinkled among the pictures; a card is its width tall, and its label
let artNeighbors = [];
const CARD_RATIO = 1 / (1 + 1.46 * 0.205);
const sprinkled = (list) => {
  const out = [...list];
  if (out.length && artSettings.neighbors)
    artNeighbors.forEach((n, i) => out.splice(Math.round(((i + 1) * out.length) / (artNeighbors.length + 1)), 0, n));
  return out;
};
const galleryRows = () => 4;

// how the pictures show, chosen in the art section's menu and kept for every page
const ART_SETTINGS = "art-settings";
// drifting unless motion is asked to be kept down
const artSettings = {
  plain: true,
  palettes: false,
  even: false,
  animate: !matchMedia("(prefers-reduced-motion: reduce)").matches,
  art: true,
  nature: true,
  pop: true,
  games: true,
  albums: true,
  films: true,
  vhs: true,
  animeVhs: true,
  wiki: true,
  neighbors: true,
};
try {
  Object.assign(artSettings, JSON.parse(localStorage.getItem(ART_SETTINGS) || "{}"));
} catch {}
const saveArtSettings = () => {
  try {
    localStorage.setItem(ART_SETTINGS, JSON.stringify(artSettings));
  } catch {}
};
const CATEGORIES = ["art", "nature", "pop", "wiki"];
// pop culture's kinds, by the collection's folder
const POP = { games: "games", albums: "albums", movies: "films", vhs: "vhs", "vhs-anime": "animeVhs" };
const popOf = (museum) => POP[museum] || POP[museum.replace(/-.*/, "")];
const kindOf = (museum) => popOf(museum) || (isNature(museum) ? "nature" : "art");
const shows = (it) => {
  if (it.kind !== "art") return artSettings.wiki;
  const pop = popOf(it.work.museum);
  return pop ? artSettings.pop && artSettings[pop] : artSettings[kindOf(it.work.museum)];
};
// each kind comes with a list of its own: shown alone, all of it; mixed, as many as one,
// the closest first, box art and VHS covers at most their share (they match bright colors closely),
// and natural history's plates (their paper left out, nearly all of each is color)
const CAPS = { games: 0.25, vhs: 0.15, nature: 0.25 };
const capOf = (pop) => (pop === "animeVhs" ? "vhs" : pop);
// as palettes, only what has one
function shownGallery() {
  const list = gallery.filter((it) => shows(it) && (!artSettings.palettes || it.palette?.length));
  const works = list.filter((it) => it.kind === "art");
  const kinds = new Set(works.map((it) => kindOf(it.work.museum)));
  if (kinds.size < 2) return list;
  const taken = {};
  let room = ART_COUNT;
  const keep = new Set(
    works.filter((it) => {
      const cap = capOf(kindOf(it.work.museum));
      if (!room || (cap in CAPS && (taken[cap] || 0) >= Math.ceil(ART_COUNT * CAPS[cap]))) return false;
      taken[cap] = (taken[cap] || 0) + 1;
      room--;
      return true;
    }),
  );
  return list.filter((it) => it.kind !== "art" || keep.has(it));
}

function addToGallery(hex, items) {
  // only pictures we keep a copy of
  items = items.filter((it) => it.image?.startsWith(`${MEDIA}/`));
  if (current?.hex !== hex || !items.length) return;
  // most of the color first, whatever the source
  gallery = [...gallery, ...items].sort((a, b) => (b.share ?? -1) - (a.share ?? -1));
  // shown first: a hidden strip has no width to measure
  filled(page.artSlide, true);
  layoutGallery();
}

// An endless strip: each row repeats its own pictures at its own length, so
// there are no blocks; only the tiles near the window are drawn. The title
// sits once in a middle row, which runs on from it both ways.
// the tiles and the title ride one track, so a drag moves a single layer
const strip = { offset: 0, source: [], rows: [], track: null, title: null, tiles: new Map(), frame: 0 };

// again: the same strip with other tiles, as a setting changed, without coming in anew
function layoutGallery({ again = false, recentre = false } = {}) {
  const list = sprinkled(shownGallery());
  const n = galleryRows();
  const rows = Array.from({ length: n }, () => ({ width: 0, items: [] }));
  // every work, in rows that all show in full; each the shortest so far
  for (const it of list) {
    const row = rows.reduce((a, b) => (b.width < a.width ? b : a));
    row.width += it.ratio || 1;
    row.items.push(it);
  }
  rows.forEach((r, k) => {
    if (!r.items.length && list.length) r.items.push(list[k % list.length]);
  });
  // the strongest at each row's start and end, so on both sides of the title
  for (const r of rows) {
    const head = [];
    const tail = [];
    r.items.forEach((it, i) => (i % 2 ? tail : head).push(it));
    r.items = [...head, ...tail.reverse()];
  }
  page.art.replaceChildren();
  if (!again) page.art.classList.remove("is-settled");
  strip.track = document.createElement("div");
  strip.track.className = "gallery__track";
  page.art.append(strip.track);
  strip.tiles = new Map();
  const title = document.createElement("div");
  title.className = "gallery__title";
  title.innerHTML = `<h2 class="title title--sub gallery__name">${escapeHTML(current.name)},<br />${artSettings.palettes ? "as palettes" : "in pictures"}.</h2>`;
  title.hidden = artSettings.plain;
  strip.track.append(title);
  strip.title = title;
  measureStrip(rows);
  if (!again || recentre) strip.offset = strip.titleWidth / 2 - page.art.clientWidth / 2;
  if (again) {
    drawStrip();
    return startDrift();
  }
  strip.entered = false;
  page.art.classList.remove("is-in");
  drawStrip();
  startDrift();
  // the pictures come in from the back once the strip is in view, outward from the title
  const seen = new IntersectionObserver(
    ([e]) => {
      if (!e.isIntersecting) return;
      seen.disconnect();
      page.art.classList.add("is-in");
      // landed: flat again, the tiles no longer layers of their own
      setTimeout(() => {
        strip.entered = true;
        page.art.classList.add("is-settled");
      }, 2100);
    },
    { threshold: 0.25 },
  );
  seen.observe(page.art);
}

// the rows of pictures, measured into tiles at the current size
function measureStrip(rows = strip.source) {
  strip.source = rows;
  const gap = parseFloat(getComputedStyle(page.art).rowGap) || 16;
  const row = (page.art.clientHeight - (rows.length - 1) * gap) / rows.length;
  strip.row = row;
  strip.gap = gap;
  strip.middle = Math.floor((rows.length - 1) / 2);
  strip.title.style.height = `${row}px`;
  strip.title.style.gap = `${gap}px`;
  if (artSettings.plain) {
    // no title: the middle row runs on through where it would be, a gap apart
    strip.titleWidth = -gap;
  } else {
    strip.title.style.width = "max-content";
    strip.titleWidth = Math.max(strip.title.offsetWidth, row * 2.8);
    strip.title.style.width = `${strip.titleWidth}px`;
  }
  strip.rows = rows.map((r) => {
    let x = 0;
    const tiles = r.items.map((it) => {
      const w = (it.ratio || 1) * row;
      const t = { it, x, w };
      x += w + gap;
      return t;
    });
    return { tiles, period: x, phase: 0 };
  });
  strip.title.style.top = `${strip.middle * (row + gap)}px`;
}

// the tiles of one row between world x a and b; the middle row runs from the
// title's end to the right and from its start to the left
function* rowTiles(r, k, a, b) {
  const { period, tiles, phase } = r;
  if (!period) return;
  if (k !== strip.middle || artSettings.plain) {
    for (let c = Math.floor((a - phase) / period) - 1; c * period + phase < b; c++)
      for (const [i, t] of tiles.entries()) yield [`${k}:${c}:${i}`, t, c * period + phase + t.x];
    return;
  }
  const right = strip.titleWidth + strip.gap;
  for (let c = Math.max(0, Math.floor((a - right) / period) - 1); c * period + right < b; c++)
    for (const [i, t] of tiles.entries()) yield [`${k}:r${c}:${i}`, t, right + c * period + t.x];
  for (let c = Math.max(0, Math.floor(-b / period) - 1); -(c + 1) * period > a - period; c++)
    for (const [i, t] of tiles.entries()) yield [`${k}:l${c}:${i}`, t, -(c + 1) * period + t.x];
}

function drawStrip() {
  const a = strip.offset - strip.row;
  const b = strip.offset + page.art.clientWidth + strip.row;
  const seen = new Set();
  strip.rows.forEach((r, k) => {
    for (const [key, t, x] of rowTiles(r, k, a, b)) {
      if (x + t.w < a || x > b) continue;
      seen.add(key);
      let el = strip.tiles.get(key);
      if (!el) {
        el = document.createElement("figure");
        el.className = t.it.kind === "neighbor" ? "tile tile--neighbor" : "tile";
        el.innerHTML = t.it.kind === "neighbor" ? t.it.html : tileHTML(t.it, gallery.indexOf(t.it));
        el.querySelector(".swatchcard")?.classList.add("swatchcard--visible");
        const reach = Math.hypot(x - strip.offset - page.art.clientWidth / 2, (k - strip.middle) * strip.row);
        const delay = strip.entered ? 0 : 400 + Math.round(Math.min(1, reach / page.art.clientWidth) * 900);
        el.style.cssText = `top:${k * (strip.row + strip.gap)}px;width:${t.w}px;height:${strip.row}px;--d:${delay}ms`;
        el.style.transform = `translateX(${x}px)`;
        strip.track.append(el);
        const img = el.querySelector("img");
        if (img?.complete && img.naturalWidth) img.classList.add("is-loaded");
        strip.tiles.set(key, el);
      } else if (drift.frame) el.style.transform = `translateX(${x}px)`;
    }
  });
  for (const [key, el] of strip.tiles) {
    if (seen.has(key) || opened?.tile === el || landing === el) continue;
    el.remove();
    strip.tiles.delete(key);
  }
  strip.track.style.transform = `translateX(${-strip.offset}px)`;
}

// the rows drifting, each the other way to the one above, the one under the pointer held;
// the middle row stays with the title
const DRIFT = 12;
const drift = { frame: 0, last: 0, held: -1, seen: true };
function startDrift() {
  if (!artSettings.animate || still() || drift.frame) return;
  drift.last = 0;
  const step = (time) => {
    if (!artSettings.animate || !page.art.isConnected) {
      drift.frame = 0;
      return;
    }
    const dt = drift.last ? Math.min(0.1, (time - drift.last) / 1000) : 0;
    drift.last = time;
    if (drift.seen && strip.rows.length && !opened && !landing) {
      strip.rows.forEach((r, k) => {
        if (k === drift.held || (k === strip.middle && !artSettings.plain)) return;
        r.phase += (k % 2 ? DRIFT : -DRIFT) * dt;
      });
      drawStrip();
    }
    drift.frame = requestAnimationFrame(step);
  };
  drift.frame = requestAnimationFrame(step);
}
function stopDrift() {
  cancelAnimationFrame(drift.frame);
  drift.frame = 0;
}

function moveStrip(dx) {
  strip.offset += dx;
  if (!strip.frame)
    strip.frame = requestAnimationFrame(() => {
      strip.frame = 0;
      drawStrip();
    });
}

// palettes come in color order
const largest = (palette = []) => palette.reduce((a, b) => (b[1] > a[1] ? b : a), palette[0]);

const tileHTML = (
  it,
  i,
) => `<button type="button" class="tile__open" data-i="${i}" aria-label="${escapeHTML(it.title || "Picture")}" style="--wash:${largest(it.palette)?.[0] || it.color || "transparent"}">
    ${
      artSettings.palettes && it.palette?.length
        ? `<span class="tile__palette${(it.ratio || 1) < 1 ? " tile__palette--tall" : ""}" style="--n:${it.palette.length}">${it.palette.map(([hex, share]) => `<i style="--share:${share};background:${hex}"></i>`).join("")}</span><img class="tile__peek" data-src="${escapeHTML(it.image)}" alt="${escapeHTML(it.title)}" decoding="async" />`
        : `<img src="${escapeHTML(it.image)}" alt="${escapeHTML(it.title)}" decoding="async" />`
    }
    ${it.title ? `<span class="small tile__name">${escapeHTML(it.title)}</span>` : ""}
    ${it.share ? `<span class="small tile__share">${Math.round(it.share * 100)}%</span>` : ""}
  </button>`;

const link = (href, text) =>
  href ? `<a href="${escapeHTML(href)}" target="_blank" rel="noopener">${escapeHTML(text)}</a>` : escapeHTML(text);

function sourceHTML(it) {
  if (it.kind === "pixel")
    return `${link("https://retrodiffusion.ai/", "Pixel art by Retro Diffusion")}, gifted to Color Names`;
  if (it.work) {
    const museum = MUSEUMS[it.work.museum];
    return museum ? link(museum.url, museum.name) : "";
  }
  const where = it.kind === "wiki" ? "Wikipedia" : "Wikimedia Commons";
  const { artist, license, licenseUrl } = it.credit || {};
  return [artist && escapeHTML(artist), license && link(licenseUrl, license), where].filter(Boolean).join(", ");
}

const pictureHTML = (it) => `<button type="button" class="lightbox__backdrop" aria-label="Close"></button>
  <figure class="lightbox__figure">
    <span class="lightbox__mat"></span>
    <div class="lightbox__frame">
      <img src="${escapeHTML(it.image)}" alt="${escapeHTML(it.title)}" />
    </div>
    <figcaption class="small lightbox__info">
      ${it.link ? link(it.link, it.title || "Untitled").replace("<a ", '<a class="lead lightbox__title" ') : `<span class="lead lightbox__title">${escapeHTML(it.title || "Untitled")}</span>`}
      ${it.by ? `<span>${escapeHTML(it.by)}</span>` : ""}
      <span class="lightbox__source">${sourceHTML(it)}</span>
    </figcaption>
    ${it.palette?.length ? `<button type="button" class="small lightbox__copy">Copy colors</button>` : ""}
    ${it.palette?.length ? `<div class="lightbox__palette">${paletteHTML(it.palette, it.color)}</div>` : ""}
  </figure>`;

const EASE = "cubic-bezier(0.3, 0.7, 0, 1)";
let opened = null;
// the tile a closing picture flies back into: the rows wait for it to land
let landing = null;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// grows from the tile it was clicked in, a frame settling round it just
// before it lands; shrinks back into it
function openPicture(tile, it) {
  closePicture(true);
  const box = document.createElement("div");
  const wide = (it.ratio || 1) > 1;
  // wider than tall: the palette along the top, else down the right
  box.className = [wide ? "lightbox lightbox--wide" : "lightbox", it.kind === "pixel" && "lightbox--pixel"]
    .filter(Boolean)
    .join(" ");
  const grow = wide ? "1 0" : "0 1";
  box.innerHTML = pictureHTML(it);
  // a dialog over the page: focus goes in, stays in, and back to the tile once it closes
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", it.title || "Picture");
  box.tabIndex = -1;
  (page.embedded ? page.root : document.body).append(box);
  const focusBefore = document.activeElement;
  box.focus({ preventScroll: true });
  const frame = box.querySelector(".lightbox__frame");
  const img = frame.querySelector("img");
  const mat = box.querySelector(".lightbox__mat");
  const info = box.querySelector(".lightbox__info");
  const copyColors = box.querySelector(".lightbox__copy");
  // around the picture's center, not the frame's
  const fly = () => {
    const from = tile.getBoundingClientRect();
    const to = img.getBoundingClientRect();
    const box = frame.getBoundingClientRect();
    const cx = to.left + to.width / 2;
    const cy = to.top + to.height / 2;
    frame.style.transformOrigin = `${cx - box.left}px ${cy - box.top}px`;
    const scale = Math.max(from.width / to.width, from.height / to.height);
    const dx = from.left + from.width / 2 - cx;
    const dy = from.top + from.height / 2 - cy;
    return [{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transform: "none" }];
  };
  const go = () => {
    // see-through, not hidden: focus goes back to it on closing, before it shows again; at
    // once, not by the tiles' own fade in, both ways
    tile.style.transition = "none";
    tile.style.opacity = "0";
    page.art.classList.add("is-behind");
    if (still()) return;
    frame.animate(fly(), { duration: 560, easing: EASE });
    mat.animate(
      [
        { opacity: 0, transform: "scale(0.94)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 380, delay: 300, easing: EASE, fill: "backwards" },
    );
    for (const el of [info, copyColors].filter(Boolean))
      el.animate(
        [
          { opacity: 0, transform: "translateY(0.6rem)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 400, delay: el === info ? 360 : 480, easing: EASE, fill: "backwards" },
      );
    // the palette once the frame has settled, swatch by swatch
    box.querySelectorAll(".lightbox__palette .art__palette > a").forEach((swatch, i) =>
      swatch.animate(
        [
          { opacity: 0, scale: grow },
          { opacity: 1, scale: "1 1" },
        ],
        { duration: 320, delay: 620 + i * 45, easing: EASE, fill: "backwards" },
      ),
    );
  };
  if (img.complete) go();
  else img.addEventListener("load", go, { once: true });
  // each swatch's closest name, for when it opens on hover
  getList("default").then((data) => {
    for (const a of box.querySelectorAll(".lightbox__palette .art__palette > a")) {
      const name = closestAny(data, a.getAttribute("aria-label")).item.name;
      a.setAttribute("aria-label", `${name}, ${a.getAttribute("aria-label")}`);
      a.insertAdjacentHTML(
        "beforeend",
        `<span class="art__square"><span class="small art__name"><span>${escapeHTML(name)}</span></span></span>`,
      );
    }
  });
  box.querySelector(".lightbox__backdrop").addEventListener("click", () => closePicture());
  // each color as the name nearest to it, and its hex
  copyColors?.addEventListener("click", async () => {
    const data = await getList("default");
    const named = it.palette.map(([hex]) => `${closestAny(data, hex).item.name} · ${hex}`);
    copy(named.join(", "), copyColors, "Copied");
  });
  opened = { box, tile, frame, mat, info, copyColors, fly, focusBefore };
}

function closePicture(now = false) {
  if (!opened) return;
  const { box, tile, frame, mat, info, copyColors, fly, focusBefore } = opened;
  opened = null;
  landing = tile;
  page.art.classList.remove("is-behind");
  const done = () => {
    if (landing === tile) landing = null;
    tile.style.opacity = "";
    tile.offsetWidth;
    tile.style.transition = "";
    box.remove();
  };
  if (box.contains(document.activeElement))
    (focusBefore?.isConnected ? focusBefore : tile).focus({ preventScroll: true });
  if (now || still()) return done();
  const fade = [{ opacity: 1 }, { opacity: 0 }];
  const swatches = [...box.querySelectorAll(".lightbox__palette .art__palette > a")].reverse();
  swatches.forEach((swatch, i) =>
    swatch.animate(
      [
        { opacity: 1, scale: "1 1" },
        { opacity: 0, scale: box.classList.contains("lightbox--wide") ? "1 0" : "0 1" },
      ],
      { duration: 110, delay: i * 8, easing: "ease-in", fill: "forwards" },
    ),
  );
  // the palette back in first, quickly, then the rest
  const delay = swatches.length && 110 + (swatches.length - 1) * 8;
  for (const el of [mat, info, copyColors].filter(Boolean))
    el.animate(fade, { duration: 160, delay, easing: "ease-in", fill: "forwards" });
  frame
    .animate([...fly()].reverse(), { duration: 460, delay: delay + 50, easing: EASE, fill: "forwards" })
    .finished.then(done);
}

const hexFromHash = () => normalizeHex(location.hash.slice(1));
// the part of the page the address names, if it names one: looked up by its id as written,
// so an odd hash (#-) can't break the lookup
function sectionOf(root) {
  let id = "";
  try {
    id = decodeURIComponent(location.hash.slice(1));
  } catch {}
  return /^[a-z][a-z-]*$/.test(id) ? root.querySelector(`[id="${id}"]`) : null;
}

const arrived = () => document.documentElement.classList.remove("is-arriving");
let arriving = 0;
function arrive() {
  clearTimeout(arriving);
  arriving = 0;
  requestAnimationFrame(() => requestAnimationFrame(arrived));
}

// every section a place to link to: a # beside its heading, and a link with one
// scrolls there once that section has its content (most arrive a moment later)
function anchors(root, signal) {
  for (const el of root.querySelectorAll("section[id], footer[id], h2[id]")) {
    const h = el.matches("h2") ? el : el.querySelector("h2");
    if (!h) continue;
    // headings whose text is set later lose it, so it comes back each time
    const add = () =>
      h.querySelector(".anchor") ||
      h.append(
        Object.assign(document.createElement("a"), {
          className: "anchor",
          href: `#${el.id}`,
          textContent: "#",
          ariaLabel: "Link to this part",
        }),
      );
    add();
    // where the address holds the color's hex, a part's # scrolls without giving that up
    h.addEventListener(
      "click",
      (e) => {
        if (!e.target.closest(".anchor") || !hexFromHash()) return;
        e.preventDefault();
        el.scrollIntoView({ block: "start" });
      },
      { signal },
    );
    const keep = new MutationObserver(add);
    keep.observe(h, { childList: true });
    signal?.addEventListener("abort", () => keep.disconnect());
  }
  const target = sectionOf(root);
  if (!target) return;
  const go = () => !target.closest("[hidden]") && (target.scrollIntoView({ block: "start" }), true);
  if (go()) return;
  const watch = new MutationObserver(() => go() && watch.disconnect());
  watch.observe(root.body || root, { attributes: true, attributeFilter: ["hidden"], subtree: true });
  setTimeout(() => watch.disconnect(), 8000);
  signal?.addEventListener("abort", () => watch.disconnect());
}

export function initDetailPage(root = document, { embedded = false, signal, onClose } = {}) {
  page.root = root;
  page.embedded = embedded;

  const q = (s) => root.querySelector(s);
  showVersion(root);
  // any hex on the page copies on a click, with a toast (copy.js)
  initHexCopy();
  // and a right click pins the color to the dock at the top (dock.js)
  initDock();
  // the online mode's button sits where the palette's was; a page of its own turns itself
  // back on when it is switched on, over the wall the next card does
  initOnline();
  wireExternalLinks();
  wireImageDrop();
  const offOnline = onOnline((on) => {
    if (on && !page.embedded && current?.hex) location.reload();
  });
  signal?.addEventListener("abort", offOnline);
  // the pipette beside the close is this page's own, here and in the wall: the query is
  // scoped to this page's root, so the bar's button is left alone (the palette's toggle is
  // dock.js's, on every page)
  initPipette(root.querySelector("[data-eyedrop]"), {
    onPick: (hex) => {
      location.hash = hex;
    },
  });
  initKeys();
  anchors(root, signal);
  page.rail = chapterRail(root, { scroller: embedded ? root : window, signal });
  Object.assign(page, {
    card: q("[data-card]"),
    place: q("[data-place]"),
    value: q("[data-value]"),
    cardName: q("[data-card-name]"),
    name: q("[data-name]"),
    intro: q("[data-intro]"),
    stats: q("[data-stats]"),
    formats: q("[data-formats]"),
    fill: q("[data-fill]"),
    colophon: q("[data-colophon]"),
    colophonColor: q("[data-colophon-color]"),
    fillHex: q("[data-fill-hex]"),
    ink: q("[data-ink]"),
    mix: q("[data-mix]"),
    about: q("[data-about]"),
    neighbors: q("[data-neighbors]"),
    complements: q("[data-complements]"),
    ramp: q("[data-ramp]"),
    harmonies: q("[data-harmonies]"),
    neighborsSlide: q("[data-neighbors-slide]"),
    harmoniesSlide: q("[data-harmonies-slide]"),
    words: q("[data-words]"),
    wordsTitle: q("[data-words-title]"),
    wordsSlide: q("[data-words-slide]"),
    dictionary: q("[data-dictionary]"),
    wiki: q("[data-wiki]"),
    meaningSlide: q("[data-meaning-slide]"),
    meaningTitle: q("[data-meaning-title]"),
    art: q("[data-art]"),
    artSlide: q("[data-art-slide]"),
    artSettingsOpen: q("[data-art-settings-open]"),
    artSettingsMenu: q("[data-art-settings-menu]"),
    pageLink: q("[data-page-link]"),
    outro: q("[data-outro]"),
  });
  page.tilt = tiltCard(page.card);
  signal?.addEventListener("abort", () => page.tilt.stop());
  // leaving a page of its own leaves the foil behind too, never half on on the way back
  addEventListener("pagehide", () => page.tilt.stop());

  // a related color opened as the wall opens one: its card glides, whole, to where the big card
  // sits, over the hero's own background, and the next page shows it there as it is
  let passing = null;
  const unpass = () => {
    if (!passing) return;
    passing.backdrop.remove();
    passing.copy.remove();
    passing.hide.cancel();
    passing.card.style.visibility = "";
    passing = null;
  };
  page.root.addEventListener(
    "click",
    (e) => {
      const a = e.target.closest("a.neighbor");
      if (!a || passing || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const card = a.querySelector(".swatchcard");
      const hex = card.querySelector(".swatchcard__row1")?.dataset.hex?.trim().toLowerCase();
      const slot = page.card.parentElement;
      if (!hex || !slot) return;
      e.preventDefault();
      const img = card.querySelector(".swatchcard__pixel");
      const place = {
        x: parseFloat(slot.style.getPropertyValue("--x")) || 0.5,
        y: parseFloat(slot.style.getPropertyValue("--y")) || 0,
        r: parseFloat(slot.style.getPropertyValue("--r")) || 6,
      };
      try {
        sessionStorage.setItem(
          "card-handoff",
          JSON.stringify({
            hex,
            name: card.querySelector(".swatchcard__row2")?.textContent.trim(),
            place,
            whole: true,
            style: card.getAttribute("style"),
            pixel:
              img && document.documentElement.classList.contains("is-pixel")
                ? { src: img.src, slug: img.dataset.slug }
                : null,
          }),
        );
      } catch {}
      // centers, so the turned boxes don't matter; the big card's where it is with the page at
      // its top (the page scrolls itself, or the window does), its slot as it doesn't tilt
      const from = card.getBoundingClientRect();
      const to = slot.getBoundingClientRect();
      const scroller = page.card.closest(".wall__page");
      const start = { x: from.left + from.width / 2, y: from.top + from.height / 2 };
      const end = { x: to.left + to.width / 2, y: to.top + to.height / 2 + (scroller ? scroller.scrollTop : scrollY) };
      const backdrop = document.createElement("div");
      Object.assign(backdrop.style, {
        position: "fixed",
        inset: "0",
        // under the logo, which is the same on every page
        zIndex: "7",
        background: getComputedStyle(page.card.closest(".color-hero")).backgroundColor,
      });
      const copy = card.cloneNode(true);
      copy.classList.add("swatchcard--visible", "swatchcard--reset");
      // laid out at its size on every frame, not a small card scaled up: sharp all the way, and
      // at the end exactly the big card, to the pixel
      const size = (el, { x, y }, r) => ({
        left: `${x}px`,
        top: `${y}px`,
        inlineSize: getComputedStyle(el).inlineSize,
        fontSize: getComputedStyle(el).fontSize,
        transform: `translate(-50%, -50%) rotate(${r}deg)`,
      });
      const frames = [size(card, start, 0), size(page.card, end, place.r)];
      Object.assign(copy.style, frames[0], { position: "fixed", margin: "0", zIndex: "100" });
      document.body.append(backdrop, copy);
      card.style.visibility = "hidden";
      // the next page brings its close button in with its text
      const hide = close.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: "ease", fill: "forwards" });
      passing = { backdrop, copy, card, hide };
      const go = () => {
        const url = new URL(a.href);
        // the same color: the address doesn't change, so nothing loads and nothing scrolls
        const still = url.pathname === location.pathname && url.search === location.search && url.hash === location.hash;
        location.href = a.href;
        if (still) {
          // behind the black the page goes back to its top, as a new page would show it
          (page.embedded ? page.root : window).scrollTo(0, 0);
          unpass();
          return;
        }
        // the same page, a new color: the copy stays until that card is shown (cardshown, in
        // render), so the page never flashes black between them; a moment at most
        if (url.pathname === location.pathname) {
          addEventListener("cardshown", unpass, { once: true });
          setTimeout(unpass, 1000);
        }
      };
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return go();
      backdrop.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease" });
      copy
        .animate(frames, { duration: 650, easing: "cubic-bezier(0.3, 0.7, 0, 1)", fill: "forwards" })
        .finished.then(go, go);
    },
    { signal },
  );
  // back here from the next page (kept in memory): as it was before
  addEventListener("pageshow", unpass, { signal });

  q("[data-share]").addEventListener("click", async () => {
    const url = page.pageLink.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: document.title, url });
      } catch {} // dismissed
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      const was = page.pageLink.textContent;
      page.pageLink.textContent = "Link copied";
      setTimeout(() => (page.pageLink.textContent = was), 1500);
    } catch {} // clipboard blocked
  });

  // a tap shows a drawing in its real colors, as hovering does; another tap, back
  page.mix.addEventListener("click", (e) => e.target.closest(".color-specs__pair")?.classList.toggle("is-lit"));

  // copied: the value stays as it is, a tick by its label says so
  const ticks = new WeakMap();
  page.formats.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-copy]");
    if (!btn) return;
    try {
      await navigator.clipboard.writeText(btn.dataset.copy);
    } catch {
      return;
    }
    toast(`Copied ${btn.dataset.copy}`);
    const label = btn.closest("div").querySelector("dt");
    label.classList.add("is-copied");
    clearTimeout(ticks.get(label));
    ticks.set(
      label,
      setTimeout(() => label.classList.remove("is-copied"), 1500),
    );
  });

  const close = q("[data-close]");
  // a page of its own, reached from the wall: back to the view it was left in
  const wallView = (() => {
    try {
      const view = JSON.parse(sessionStorage.getItem("wall-view"));
      return view && Date.now() - view.at < 6 * 3600e3 ? view.href : null;
    } catch {
      return null;
    }
  })();
  let closing = false;
  close.addEventListener("click", (e) => {
    if (onClose) {
      e.preventDefault();
      onClose();
      return;
    }
    e.preventDefault();
    if (closing) return;
    closing = true;
    try {
      sessionStorage.setItem("wall-return", "1");
    } catch {}
    // the color this page shows now, which may be a related one: the space comes back to it.
    // The list comes back as it was left, its search and its place, no color chosen in it.
    // Opened from a pinned color or a shared link there's no view to return to: the wall then
    // opens on the color that was closed, not at home in its zero state
    const back = wallView ? new URL(wallView) : new URL(siteURL());
    const now = hexFromHash() || builtPage?.hex;
    if (now && back.searchParams.get("view") !== "az") back.searchParams.set("c", now.replace("#", ""));
    // the foil goes over a third of a second, as it comes: the page waits for it
    page.tilt.stop();
    setTimeout(() => (location.href = back.href), 300);
  });
  // embedded, every link home closes too
  if (onClose) {
    root.querySelectorAll('a[href="../"]:not([data-close])').forEach((a) =>
      a.addEventListener("click", (e) => {
        e.preventDefault();
        onClose();
      }),
    );
  }
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") close.click();
    },
    { signal },
  );

  const show = () => {
    // a part of the page shown already: only go there
    const part = current && sectionOf(root);
    if (part) return part.scrollIntoView({ block: "start" });
    const hex = hexFromHash() || (!embedded && builtPage?.hex) || null;
    if (hex) render(hex);
    else if (!embedded) location.replace(siteURL());
  };
  window.addEventListener("hashchange", show, { signal });
  page.art.addEventListener(
    "load",
    (e) => {
      if (e.target.tagName === "IMG") e.target.classList.add("is-loaded");
    },
    { capture: true, signal },
  );
  page.art.addEventListener(
    "error",
    (e) => {
      if (e.target.tagName !== "IMG" || e.target.classList.contains("tile__peek")) return;
      const before = gallery.length;
      gallery = gallery.filter((it) => it.image !== e.target.getAttribute("src"));
      if (gallery.length !== before)
        requestAnimationFrame(() => (gallery.length ? layoutGallery() : (page.artSlide.hidden = true)));
    },
    { capture: true, signal },
  );
  // wheel sideways (or with shift), drag with a mouse, swipe on touch. Only a mostly
  // sideways wheel moves the strip: a trackpad scrolling down drifts a little sideways
  // too, and taking that would hold the page still
  page.art.addEventListener(
    "wheel",
    (e) => {
      const dx = e.shiftKey ? e.deltaX || e.deltaY : Math.abs(e.deltaX) > Math.abs(e.deltaY) * 2 ? e.deltaX : 0;
      if (!dx) return;
      e.preventDefault();
      moveStrip(dx);
    },
    { passive: false, signal },
  );
  let drag = null;
  let coast = 0;
  page.art.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button) return;
      cancelAnimationFrame(coast);
      drag = { id: e.pointerId, x: e.clientX, last: e.clientX, t: performance.now(), v: 0, moved: false };
    },
    { signal },
  );
  page.art.addEventListener(
    "pointermove",
    (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moved && Math.abs(e.clientX - drag.x) > 5) {
        drag.moved = true;
        page.art.setPointerCapture(e.pointerId);
        page.art.classList.add("is-dragging");
      }
      if (!drag.moved) return;
      const now = performance.now();
      const dx = drag.last - e.clientX;
      drag.v = dx / Math.max(1, now - drag.t);
      drag.last = e.clientX;
      drag.t = now;
      moveStrip(dx);
    },
    { signal },
  );
  const release = () => {
    if (!drag) return;
    const { moved, v } = drag;
    drag = null;
    page.art.classList.remove("is-dragging");
    if (!moved) return;
    page.art.addEventListener("click", (e) => e.stopPropagation(), { capture: true, once: true });
    let speed = v * 16;
    const glide = () => {
      speed *= 0.94;
      if (Math.abs(speed) < 0.3) return;
      moveStrip(speed);
      coast = requestAnimationFrame(glide);
    };
    coast = requestAnimationFrame(glide);
  };
  page.art.addEventListener("pointerup", release, { signal });
  page.art.addEventListener("pointercancel", release, { signal });
  page.art.addEventListener(
    "click",
    (e) => {
      const open = e.target.closest(".tile__open");
      if (open) openPicture(open.parentElement, gallery[+open.dataset.i]);
    },
    { signal },
  );
  // the row under a mouse holds still while the rows drift
  page.art.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType !== "mouse" || !strip.row) return;
      drift.held = Math.floor((e.clientY - page.art.getBoundingClientRect().top) / (strip.row + strip.gap));
    },
    { signal },
  );
  page.art.addEventListener("pointerleave", () => (drift.held = -1), { signal });
  // as palettes, a picture loads only once it's looked at, under the pointer
  page.art.addEventListener(
    "pointerover",
    (e) => {
      const peek = e.target.closest(".tile")?.querySelector(".tile__peek[data-src]");
      if (!peek) return;
      peek.src = peek.dataset.src;
      peek.removeAttribute("data-src");
    },
    { signal },
  );
  const inView = new IntersectionObserver(([e]) => (drift.seen = e.isIntersecting));
  inView.observe(page.art);
  signal?.addEventListener("abort", () => {
    inView.disconnect();
    stopDrift();
  });

  // the art section's menu: how the pictures show, and which
  const menu = page.artSettingsMenu;
  const items = [...menu.querySelectorAll("[data-art-setting]")];
  const sync = () => {
    items.forEach((b) => b.setAttribute("aria-checked", artSettings[b.dataset.artSetting]));
    // same width only means something as palettes
    menu.querySelector('[data-art-setting="even"]').setAttribute("aria-disabled", !artSettings.palettes);
    // pop culture's kinds only while it shows
    for (const pop of new Set(Object.values(POP)))
      menu.querySelector(`[data-art-setting="${pop}"]`).setAttribute("aria-disabled", !artSettings.pop);
    page.art.classList.toggle("is-even", artSettings.even);
  };
  const toggleMenu = (open = menu.hidden) => {
    menu.hidden = !open;
    page.artSettingsOpen.setAttribute("aria-expanded", open);
  };
  sync();
  // gone once the section is nearly scrolled away, before it meets the logo
  const settings = page.artSettingsOpen.parentElement;
  const leaving = new IntersectionObserver(
    ([e]) => {
      settings.classList.toggle("is-away", !e.isIntersecting);
      if (!e.isIntersecting) toggleMenu(false);
    },
    { rootMargin: "-25% 0px 0px 0px" },
  );
  leaving.observe(page.art);
  signal?.addEventListener("abort", () => leaving.disconnect());
  page.artSettingsOpen.addEventListener("click", () => toggleMenu(), { signal });
  const fold = menu.querySelector("[data-art-fold]");
  fold.addEventListener(
    "click",
    () => {
      const open = fold.getAttribute("aria-expanded") !== "true";
      fold.setAttribute("aria-expanded", open);
      menu.querySelector(`#${fold.getAttribute("aria-controls")}`).hidden = !open;
    },
    { signal },
  );
  menu.addEventListener(
    "click",
    (e) => {
      const b = e.target.closest("[data-art-setting]");
      if (!b) return;
      const key = b.dataset.artSetting;
      if (b.getAttribute("aria-disabled") === "true") return;
      // at least one kind of picture stays
      const last = (keys) => keys.includes(key) && artSettings[key] && keys.filter((k) => artSettings[k]).length < 2;
      if (last(CATEGORIES) || last([...new Set(Object.values(POP))])) return;
      artSettings[key] = !artSettings[key];
      saveArtSettings();
      sync();
      if (key === "animate") return artSettings.animate ? startDrift() : stopDrift();
      if (key === "even") return;
      if (gallery.length) layoutGallery({ again: strip.entered, recentre: key === "plain" });
    },
    { signal },
  );
  document.addEventListener(
    "pointerdown",
    (e) => !menu.hidden && !e.target.closest("[data-art-settings]") && toggleMenu(false),
    { signal },
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || menu.hidden) return;
      e.stopImmediatePropagation();
      toggleMenu(false);
      page.artSettingsOpen.focus();
    },
    { capture: true, signal },
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (!opened) return;
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        closePicture();
      } else if (e.key === "Tab") {
        // round and round inside the picture's dialog
        const stops = [...opened.box.querySelectorAll("a[href], button")];
        const at = stops.indexOf(document.activeElement);
        const next =
          at < 0 ? stops.at(e.shiftKey ? -1 : 0) : stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length];
        if (next) {
          e.preventDefault();
          next.focus();
        }
      } else if ([" ", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(e.key)) e.preventDefault();
    },
    { capture: true, signal },
  );
  // the page stays where it is while a picture is open
  for (const type of ["wheel", "touchmove"])
    window.addEventListener(type, (e) => opened && e.preventDefault(), { capture: true, passive: false, signal });
  signal?.addEventListener("abort", () => closePicture(true));

  window.addEventListener(
    "resize",
    () => {
      if (page.name.textContent) fitTitle();
      if (gallery.length && strip.title) {
        measureStrip();
        for (const [key, el] of strip.tiles) {
          if (opened?.tile === el || landing === el) continue;
          el.remove();
          strip.tiles.delete(key);
        }
        drawStrip();
      }
    },
    { signal },
  );
  show();
}
