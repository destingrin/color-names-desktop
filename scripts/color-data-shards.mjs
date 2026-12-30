// The fetched page JSONs, gathered into one file per three letters of slug: what the app ships
// is a few thousand small files read on demand, not 32 000 assets in the bundle. For the source
// tree the shards are packed into one compressed file and unpacked before a dev run or build.
//
//   node scripts/color-data-shards.mjs            build shards from .color-data, then pack them
//   node scripts/color-data-shards.mjs pack       pack public/color-data into color-data.pack.gz
//   node scripts/color-data-shards.mjs unpack     restore public/color-data from color-data.pack.gz

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const CACHE = resolve(here, "../.color-data");
const OUT = resolve(here, "../public/color-data");
const PACK = resolve(here, "../color-data.pack.gz");
const SHARD = /^shard-[a-z0-9-]+\.json$/;
const mode = process.argv[2];

function pack() {
  const names = readdirSync(OUT).filter((f) => f.endsWith(".json")).sort();
  const bad = names.filter((f) => !SHARD.test(f));
  if (bad.length) throw new Error(`pack: unexpected file in color-data: ${bad[0]}`);
  if (!names.length) throw new Error(`pack: no shards in ${OUT}`);
  const lines = names.map((file) => JSON.stringify({ file, text: readFileSync(join(OUT, file), "utf8") }));
  const gz = gzipSync(Buffer.from(`${lines.join("\n")}\n`, "utf8"), { level: 9 });
  writeFileSync(PACK, gz);
  console.log(`${names.length} shards packed into ${PACK} (${(gz.length / 1024 / 1024).toFixed(2)} MB)`);
}

function unpack() {
  if (!existsSync(PACK)) throw new Error(`unpack: no archive at ${PACK}`);
  const text = gunzipSync(readFileSync(PACK)).toString("utf8");
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  let count = 0;
  for (const line of text.split("\n")) {
    if (!line) continue;
    const { file, text: body } = JSON.parse(line);
    if (!SHARD.test(file)) throw new Error(`unpack: bad shard name ${file}`);
    writeFileSync(join(OUT, file), body, "utf8");
    count++;
  }
  console.log(`${count} shards unpacked into ${OUT}`);
}

if (mode === "pack") {
  pack();
} else if (mode === "unpack") {
  unpack();
} else {
  // how many letters of a slug name a shard: three by default, more shards but smaller files
  const PREFIX = Number(mode) || 3;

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
  pack();
}
