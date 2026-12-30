<p align="center">
  <img src="icon.svg" width="119" height="119" alt="Color Names Desktop icon" />
</p>

<h1 align="center">Color Names Desktop</h1>

<p align="center"><strong>English</strong> | <a href="README.ru.md">Русский</a></p>

It's an offline desktop version of [Color Names](https://github.com/meodai/color-names) project: fly through a 3D cloud of manually named color swatches with search by name, hex or color-picker. Every color has a page with description, neighbors, harmonies, definitions, references and pixel art icon.

## The project it comes from

**Color Names** is a community-grown collection of unique, human-authored color names. Roughly 32,000 names were merged from many sources and shaped by hundreds of contributors into one strictly curated list: every entry has a valid hex code, names and values stay unique, capitalization and formatting follow one set of rules, and the result is published as open data.

What the original project did:

- assembled and curated the list of color names, and resolved duplicates across sources;
- keeps the list alive with a global community of contributors and human review;
- publishes the data openly under the MIT license, with a website at [names.color.pizza](https://names.color.pizza/) to explore it.

Attribution:

- color-names list and curation: David Aerne ([@meodai](https://github.com/meodai)) and the Color Names contributors, since 2017;
- the website this app is a desktop build of: [names.color.pizza](https://names.color.pizza/);
- this desktop app: built by [@destringrin](https://github.com/destingrin) on top of that work.

The original MIT notice is kept in [LICENSE](LICENSE), and the desktop app's additions are released under the same license.

## What this desktop app adds

### Fully offline
The wall, the color pages and pixel art all work without internet. Media that has been seen is kept on this computer, and the app serves it the same online and offline: a cached page behaves exactly like a fetched one.

### The full database, on demand
A download in the settings saves the entire collection to disk:

- pixel art database bundled with the app
- you can cache visited pages and keep it, or download whole library with all catalogs and every grid image **(*~13GB*)**
- choose a folder for media storage yourself (by default beside the executable) and clear everything with a single click.

### Color picker
Pick a color from anywhere on the screen - not just inside the app window - with a native color dropper, and land on its nearest named color.

### Palette
Pin colors to the dock to keep them at hand, and click a pin to open its page.

### Image color extraction
Drop an image into the app and it is broken down into its primary colors, each shown with its name and reference.

### Improved workflow

- main screen can now be navigated with the keyboard as well as the mouse (**WASD** to move, **QE** to rotate)
- hex codes can be copied with a single **left** click and any color can be pinned to the palette with a single **right** click
- native app runs **significantly faster** than the original
- default card view is plain **quads** instead of swatches, **pixel art** view is improved with more appropriate transitions
- added a **settings page** where you can tune all UI elements, set the rules for online features, and manage the cache and card effects
- added more color harmonies to choose from (**Analogous, Split complementary, Triad, Square and Compound**)

## Install

Download `Color-Names-Desktop.exe` from [Releases](../../releases) and run it — no installation needed. It is a single portable executable (about 51 MB) with everything built in: it runs from any folder and needs no files beside it, only the WebView2 runtime that Windows 10/11 already has.

## Build from source

You need Node.js, the Rust toolchain and the Tauri prerequisites for Windows (WebView2).

```bash
npm install
npm run desktop:dev    # development window with hot reload
npm run desktop:build  # portable exe in src-tauri/target/release and NSIS installer in bundle/nsis
```

The 2,231 color-page shards are stored packed in `color-data.pack.gz` and unpacked automatically before `npm run dev` / build.

## License

MIT - see [LICENSE](LICENSE). The color names, the original website and this desktop app are all under it; please keep the original copyright notice when reusing the list.
