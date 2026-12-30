// .pixel-src -> one pack file and its index, for src-tauri/resources: the app reads a file's
// bytes out of the pack by its media path. Run from names.color.pizza after pixel-src.mjs.
import fs from "node:fs";
import path from "node:path";

const SRC = path.resolve(".pixel-src");
const OUT = path.resolve("src-tauri", "resources");
const PACK = path.join(OUT, "pixel-pack.bin");
const INDEX = path.join(OUT, "pixel-index.json");

const files = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else files.push(full);
  }
};
walk(SRC);
files.sort();

fs.mkdirSync(OUT, { recursive: true });
const index = {};
const chunks = [];
let offset = 0;
for (const file of files) {
  const key = path.relative(SRC, file).split(path.sep).join("/");
  const buf = fs.readFileSync(file);
  index[key] = [offset, buf.length];
  chunks.push(buf);
  offset += buf.length;
}
fs.writeFileSync(PACK, Buffer.concat(chunks));
fs.writeFileSync(INDEX, JSON.stringify(index));
console.log(`packed ${files.length} files into ${(offset / 1048576).toFixed(2)} MB`);
console.log(`index: ${(fs.statSync(INDEX).size / 1024).toFixed(0)} kB`);
console.log(`  tiles: ${Object.keys(index).filter((k) => k.startsWith("pixel/")).length}`);
console.log(`  sheets: ${Object.keys(index).filter((k) => k.startsWith("pixel-atlas/")).length}`);
console.log(`  atlas json: ${Object.keys(index).filter((k) => k.startsWith("data/")).length}`);
