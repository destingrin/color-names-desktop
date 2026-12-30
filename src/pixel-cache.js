// What the pixel mode has fetched: the atlas index and the picture bytes. With the online mode
// off, only what is here is used - the webview's own cache is never asked, since a miss there
// would go to the network.
const DB = "cn-pixel";
const STORE = "media";
// the info of pages the user opened, kept apart from the pictures
const PAGES = "pages";
let opening = null;

function open() {
  opening ??= new Promise((done, fail) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains(PAGES)) db.createObjectStore(PAGES);
    };
    req.onsuccess = () => done(req.result);
    req.onerror = () => fail(req.error);
  });
  return opening;
}

async function run(mode, fn, store = STORE) {
  const db = await open();
  return new Promise((done, fail) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => done(req?.result);
    tx.onerror = () => fail(tx.error);
    tx.onabort = () => fail(tx.error);
  });
}

export const cacheGet = (key) => run("readonly", (store) => store.get(key)).catch(() => null);
export const cachePut = (key, value) => run("readwrite", (store) => store.put(value, key)).catch(() => {});
// Clear takes both: the pictures and the pages kept
export const cacheClear = () =>
  Promise.all([
    run("readwrite", (store) => store.clear()).catch(() => {}),
    run("readwrite", (store) => store.clear(), PAGES).catch(() => {}),
  ]);

// the info of pages the user opened, kept under their address
export const pageGet = (key) => run("readonly", (store) => store.get(key), PAGES).catch(() => null);
export const pagePut = (key, value) => run("readwrite", (store) => store.put(value, key), PAGES).catch(() => {});
