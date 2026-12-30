// The color's harmonies, as a color wheel names them: a row of six colors each, made in OKLCH
// from the base (the first three by pro-color-harmonies, the list author's own library; the
// square and the compound here), to be shown as the named colors nearest to them, so every card
// is a color of the list with a page of its own.
import { ColorPaletteGenerator } from "pro-color-harmonies";
import { formatHex } from "culori";
import { hexToRgb, rgbToOklab } from "./names.js";

const toOklch = (hex) => {
  const [l, a, b] = rgbToOklab(hexToRgb(hex));
  return { l, c: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
};

const hexOf = ({ l, c, h }) => formatHex({ mode: "oklch", l, c, h });

// a gray has no hue to turn: the wheel has nothing to say about it
const ACHROMATIC = 0.015;

// a point on the wheel the icon draws: degrees from the top, clockwise, on the middle of the band
const RING = 8.2;
const at = (deg, r = RING) => [
  +(12 + r * Math.sin((deg * Math.PI) / 180)).toFixed(2),
  +(12 - r * Math.cos((deg * Math.PI) / 180)).toFixed(2),
];

// Every icon is the same wheel, drawn the same way from the measurements of Adobe Color's
// harmony thumbnails: a band of light gray 2.55 thick at radius 8.2 of 24, the colors as dots
// of radius 1.3 on its middle, lines 0.43 thick. What differs is only where the dots and lines
// fall: a fan of spokes from the center (analogous, split, compound) or the shape from dot to
// dot around the outside (triad, square).
const node = (deg) => {
  const [x, y] = at(deg);
  return `<circle class="harmony-icon__node" cx="${x}" cy="${y}" r="1.3" />`;
};
const spoke = (deg) => {
  const [x, y] = at(deg);
  return `<path class="harmony-icon__line" d="M12 12L${x} ${y}" />`;
};
const chord = (a, b) => {
  const [x1, y1] = at(a);
  const [x2, y2] = at(b);
  return `<path class="harmony-icon__line" d="M${x1} ${y1}L${x2} ${y2}" />`;
};
const wheel = (degs, lines) =>
  `<svg class="harmony-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle class="harmony-icon__ring" cx="12" cy="12" r="${RING}" />
          ${lines.join("")}
          ${degs.map(node).join("")}
        </svg>`;

const WHEEL = {
  analogous: wheel([0, -41, 41], [0, -41, 41].map(spoke)),
  split: wheel([0, 139, 221], [0, 139, 221].map(spoke)),
  triad: wheel([0, 120, 240], [chord(0, 120), chord(120, 240), chord(240, 0)]),
  square: wheel(
    [45, 135, 225, 315],
    [chord(45, 135), chord(135, 225), chord(225, 315), chord(315, 45)],
  ),
  compound: wheel([0, 151.5, 208.5], [0, 151.5, 208.5].map(spoke)),
};

// the rows, in the wheel's order: the library's three rows open with the base, as the base is
// one of their colors; the square and compound leave the base out, as it is on the page itself
const ROWS = [
  { id: "analogous", chapter: "Analogous", title: "Its analogues.", type: "analogous" },
  { id: "split", chapter: "Split", title: "Split apart.", type: "splitComplementary" },
  { id: "triad", chapter: "Triad", title: "In threes.", type: "triadic" },
  { id: "square", chapter: "Square", title: "In fours.", type: "square" },
  { id: "compound", chapter: "Compound", title: "Compounded.", type: "compound" },
];

// the light half-tone of a step: the same hue, raised in lightness and softened
const light = ({ l, c, h }) => ({ l: Math.min(0.95, l + 0.16), c: c * 0.85, h });

// the square: its three other corners at the base's lightness and chroma, each with a light
// half-tone, so the row reads as three colors and three half-tones
const square = ({ l, c, h }) =>
  [90, 180, 270].flatMap((turn) => [
    hexOf({ l, c, h: h + turn }),
    hexOf(light({ l, c, h: h + turn })),
  ]);

// the compound as the wheel's icon draws it (0, 151.5, 208.5): the light and dark tones of the
// base's hue and the two colors either side of its opposite, each with a light half-tone; the
// base and the opposite itself are left out
const compound = ({ l, c, h }) => [
  hexOf({ l: Math.min(0.95, l + 0.18), c: c * 0.75, h }),
  hexOf({ l: Math.max(0.12, l - 0.16), c: c * 1.05, h }),
  ...[151.5, 208.5].flatMap((turn) => [
    hexOf({ l, c: c * 0.95, h: h + turn }),
    hexOf(light({ l, c: c * 0.95, h: h + turn })),
  ]),
];

const steps = (base, type) =>
  (type === "square"
    ? square(base)
    : type === "compound"
      ? compound(base)
      : ColorPaletteGenerator.generate(base, type, { style: "square", clampToGamut: true }).map(hexOf)
  ).filter((hex, i, all) => all.indexOf(hex) === i);

// the rows of steps for a color; none for a gray, whose colors differ only in lightness
export function harmonyRows(hex) {
  const base = toOklch(hex);
  if (base.c < ACHROMATIC) return [];
  return ROWS.map((row) => ({ ...row, icon: WHEEL[row.id], steps: steps(base, row.type) })).filter(
    (row) => row.steps.length,
  );
}
