// The wall's two bars - the search field and the colorspace pill (the models and the list) - can
// be hidden from the settings page. The choice is kept, and both hide from the first frame
// (style.css, html.is-search-off / html.is-colorspace-off), as the pipette's does.
const SEARCH_KEY = "cn-search-off";
const SPACE_KEY = "cn-colorspace-off";

const read = (key) => {
  try {
    const kept = localStorage.getItem(key);
    return kept === null ? true : kept === "1";
  } catch {
    return true;
  }
};
const keep = (key, off) => {
  try {
    localStorage.setItem(key, off ? "1" : "0");
  } catch {}
};

let searchOff = read(SEARCH_KEY);
let spaceOff = read(SPACE_KEY);
document.documentElement.classList.toggle("is-search-off", searchOff);
document.documentElement.classList.toggle("is-colorspace-off", spaceOff);

export const isSearchOff = () => searchOff;
export const isColorspaceOff = () => spaceOff;

export function setSearchOff(next) {
  searchOff = next;
  document.documentElement.classList.toggle("is-search-off", searchOff);
  keep(SEARCH_KEY, searchOff);
}

export function setColorspaceOff(next) {
  spaceOff = next;
  document.documentElement.classList.toggle("is-colorspace-off", spaceOff);
  keep(SPACE_KEY, spaceOff);
}
