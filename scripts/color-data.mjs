// A color's page JSON, for every color, kept beside the app so the offline copy shows what
// the site's own pages show: the written description, the dictionary, the wiki text.
//
//   node scripts/color-data.mjs [--site https://names.color.pizza/] [--limit 20] [--force]
//
// Each page is fetched once, its <script id="color-data"> taken out, and written to
// public/color-data/<first two of slug>/<slug>.json. A file already there is left alone, so
// a stopped run goes on from where it stopped; --force fetches again.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { slugsOf } from "../src/names.js";

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const k = process.argv.indexOf(`--${name}`);
  return k > 0 ? process.argv[k + 1] : fallback;
};
const SITE = (process.env.SITE_URL || arg("site", "https://names.color.pizza/")).replace(/\/?$/, "/");
const LIST = resolve(here, "../color-names/src/colornames.csv");
const OUT = resolve(here, "../public/color-data");
const LIMIT = Number(arg("limit", 0)) || 0;
const FORCE = process.argv.includes("--force");
const WORKERS = Number(arg("workers", 6)) || 6;

const COPY = /<script type="application\/json" id="color-data">([\s\S]*?)<\/script>/;

const items = readFileSync(LIST, "utf8")
  .split("\n")
  .slice(1)
  .filter(Boolean)
  .map((line) => {
    const [name, hex] = line.split(",");
    return { name, hex: hex.toLowerCase() };
  });
const slugs = slugsOf(items);
const todo = items
  .map((it) => ({ ...it, slug: slugs.get(it.name) }))
  .filter((it) => it.slug)
  .filter((it) => FORCE || !existsSync(join(OUT, it.slug.slice(0, 2), `${it.slug}.json`)));
const queue = LIMIT ? todo.slice(0, LIMIT) : todo;
console.log(`${items.length} colors, ${queue.length} to fetch, ${WORKERS} at a time`);

let done = 0;
let kept = 0;
const failures = [];

async function one(it, tries = 3) {
  for (let t = 1; t <= tries; t++) {
    try {
      const res = await fetch(new URL(`color/${it.slug}/`, SITE), { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`${res.status}`);
      const html = await res.text();
      const json = html.match(COPY)?.[1];
      if (!json) throw new Error("no color-data");
      const data = JSON.parse(json);
      if (data.name !== it.name) throw new Error(`name '${data.name}' not '${it.name}'`);
      const dir = join(OUT, it.slug.slice(0, 2));
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${it.slug}.json`);
      writeFileSync(`${file}.tmp`, JSON.stringify(data), "utf8");
      renameSync(`${file}.tmp`, file);
      kept++;
      return;
    } catch (e) {
      if (t === tries) {
        failures.push(`${it.slug}: ${e.message}`);
        return;
      }
      await new Promise((r) => setTimeout(r, 400 * t));
    }
  }
}

async function worker() {
  while (queue.length) {
    const it = queue.shift();
    await one(it);
    done++;
    if (done % 100 === 0) console.log(`${done} done, ${kept} kept, ${failures.length} failed`);
  }
}

await Promise.all(Array.from({ length: WORKERS }, worker));
console.log(`finished: ${done} fetched, ${kept} kept, ${failures.length} failed`);
for (const f of failures.slice(0, 20)) console.log(`  ${f}`);
if (failures.length > 20) console.log(`  ... and ${failures.length - 20} more`);
