// The picture's main colors: k-means in OKLab, on a small drawing of it. The palette is the
// clusters with their share of the picture, the largest first.
const toOklab = (r, g, b) => {
  const lin = (v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

const toHex = ([L, a, b]) => {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  return (
    "#" +
    [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ]
      .map((v) => {
        v = Math.min(1, Math.max(0, v));
        const c = Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
        return c.toString(16).padStart(2, "0");
      })
      .join("")
  );
};

const K = 8;
const ITERATIONS = 12;

self.onmessage = (e) => {
  const { data } = e.data;
  const pixels = [];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    pixels.push(toOklab(data[i], data[i + 1], data[i + 2]));
  }
  if (!pixels.length) return self.postMessage([]);
  const k = Math.min(K, pixels.length);
  // seeds spread through the picture, not random: the same picture gives the same palette
  const centers = Array.from({ length: k }, (_, i) => pixels[Math.floor(((i + 0.5) * pixels.length) / k)].slice());
  const assign = new Int32Array(pixels.length);
  for (let it = 0; it < ITERATIONS; it++) {
    for (let p = 0; p < pixels.length; p++) {
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < k; c++) {
        const d =
          (pixels[p][0] - centers[c][0]) ** 2 +
          (pixels[p][1] - centers[c][1]) ** 2 +
          (pixels[p][2] - centers[c][2]) ** 2;
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      assign[p] = best;
    }
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let p = 0; p < pixels.length; p++) {
      const c = assign[p];
      sums[c][0] += pixels[p][0];
      sums[c][1] += pixels[p][1];
      sums[c][2] += pixels[p][2];
      sums[c][3]++;
    }
    for (let c = 0; c < k; c++) {
      if (!sums[c][3]) continue;
      centers[c] = [sums[c][0] / sums[c][3], sums[c][1] / sums[c][3], sums[c][2] / sums[c][3]];
    }
  }
  const counts = new Array(k).fill(0);
  for (let p = 0; p < pixels.length; p++) counts[assign[p]]++;
  const palette = centers
    .map((c, i) => [toHex(c), +((counts[i] / pixels.length) * 100).toFixed(1)])
    .filter(([, share]) => share >= 1)
    .sort((a, b) => b[1] - a[1]);
  self.postMessage(palette);
};
