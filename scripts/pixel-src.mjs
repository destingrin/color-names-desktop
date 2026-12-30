// The whole pixel set, into .pixel-src, as the media bucket lays it out: the atlas index, its
// sheets, and every drawing. Run from names.color.pizza.
import fs from "node:fs";
import path from "node:path";

const MEDIA = "https://media.color.pizza/";
const OUT = path.resolve(".pixel-src");
const LIMIT = +process.argv[2] || Infinity;
const CONCURRENCY = 24;

const r = await fetch(`${MEDIA}data/pixel-atlas.json?t=0`, { cache: "no-store" });
if (!r.ok) throw new Error(`atlas: ${r.status}`);
const atlas = await r.json();
fs.mkdirSync(path.join(OUT, "data"), { recursive: true });
fs.writeFileSync(path.join(OUT, "data", "pixel-atlas.json"), JSON.stringify(atlas));

const jobs = [];
for (let n = 0; n < atlas.sheets.length; n++) jobs.push({ url: `${MEDIA}pixel-atlas/${atlas.sheets[n]}`, file: path.join(OUT, "pixel-atlas", atlas.sheets[n]) });
for (let i = 0; i < Math.min(atlas.slugs.length, LIMIT); i++)
  jobs.push({ url: `${MEDIA}pixel/${atlas.slugs[i]}.webp?v=${atlas.v[i]}`, file: path.join(OUT, "pixel", `${atlas.slugs[i]}.webp`) });

let done = 0;
let failed = 0;
let bytes = 0;
async function one() {
  while (jobs.length) {
    const job = jobs.shift();
    fs.mkdirSync(path.dirname(job.file), { recursive: true });
    for (let tries = 0; tries < 3; tries++) {
      try {
        const res = await fetch(job.url);
        if (!res.ok) throw new Error(String(res.status));
        const buf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(job.file, buf);
        bytes += buf.length;
        break;
      } catch (e) {
        if (tries === 2) failed++;
        else await new Promise((ok) => setTimeout(ok, 300 * (tries + 1)));
      }
    }
    done++;
    if (done % 2000 === 0) console.log(`${done}/${done + jobs.length} files, ${(bytes / 1048576).toFixed(1)} MB, failed ${failed}`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, one));
console.log(`finished: ${done} files, ${(bytes / 1048576).toFixed(1)} MB, failed ${failed}`);
