// The fetched page JSONs, gathered into one file per three letters of slug: what the app ships
// is a few thousand small files read on demand, not 32 000 assets in the bundle.
//
//   node scripts/color-data-shards.mjs

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const CACHE = resolve(here, "../.color-data");
const OUT = resolve(here, "../public/color-data");
// how many letters of a slug name a shard: three by default, more shards but smaller files
const PREFIX = Number(process.argv[2]) || 3;

const shards = new Map();
let files = 0;
for (const dir of readdirSync(CACHE, { withFileTypes: true }).filter((d) => d.isDirectory())) {
  for (const f of readdirSync(join(CACHE, dir.name)).filter((f) => f.endsWith(".json"))) {
    const slug = f.slice(0, -5);
    const key = slug.slice(0, PREFIX);
    if (!shards.has(key)) shards.set(key, {});
    // the words only: pictures, sounds and the art list come from the site in online mode
    const d = JSON.parse(readFileSync(join(CACHE, dir.name, f), "utf8"));
    shards.get(key)[slug] = {
      name: d.name,
      hex: d.hex,
      slug: d.slug,
      description: d.description,
      adopted: d.adopted,
      looked: { definitions: d.looked?.definitions || [], entries: d.looked?.entries || [] },
    };
    files++;
  }
}
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
let bytes = 0;
for (const [key, data] of shards) {
  const text = JSON.stringify(data);
  // never the bare key: "con", "nul" and the like are Windows devices, and a file so named
  // blocks whatever reads it (a build hung on con.json for hours)
  writeFileSync(join(OUT, `shard-${key}.json`), text, "utf8");
  bytes += text.length;
}
console.log(`${files} pages into ${shards.size} shards, ${(bytes / 1024 / 1024).toFixed(1)} MB`);
