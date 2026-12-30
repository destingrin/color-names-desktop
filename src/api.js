import { OFFLINE } from "./offline.js";

const cache = new Map();

// The list sits at the site's root, not beside the page: a color page lives in /color/, where
// "colornames.json" would resolve to /color/colornames.json (the dev server answers that with
// its HTML fallback). Pages carry <html data-root>, so resolve the way the site's links do.
const namesURL = () =>
  new URL("colornames.json", new URL(document.documentElement.dataset.root || "./", location.href)).href;

// The list comes from public/colornames.json (written from color-names/src/colornames.csv).
// With OFFLINE=false it asks api.color.pizza, as the original did.
export function loadList(name = "default") {
  if (!cache.has(name)) {
    cache.set(
      name,
      (OFFLINE
        ? fetch(namesURL()).then((res) => res.json())
        : fetch(`https://api.color.pizza/v1/?list=${name}&v=${__LIST_KEY__}`)
            .then((res) => res.json())
            .then((data) => data.colors || [])
      )
        .then((data) => (Array.isArray(data) ? data : data.colors || []))
        .catch((err) => {
          cache.delete(name); // so a later call retries
          throw err;
        }),
    );
  }
  return cache.get(name);
}
