/*
 * Picks the colours of the lyric video from a cover image: one vivid accent, a dark background
 * in the same hue, and a second accent a little way round the colour wheel.
 * Pure: it takes RGBA pixels (Uint8ClampedArray) so it can be tested without a canvas.
 */

function rgbToHsl(r, g, b) {
  const rr = r / 255;
  const gg = g / 255;
  const bb = b / 255;
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === rr) h = ((gg - bb) / d) % 6;
  else if (max === gg) h = (bb - rr) / d + 2;
  else h = (rr - gg) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

function hslToHex(h, s, l) {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  const hex = (v) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return "#" + hex(r) + hex(g) + hex(b);
}

const BUCKETS = 24;

/**
 * Returns { bg, bg2, accent, accent2, ink } or null when the image has no clear colour
 * (grey, black or white covers), so the caller can keep the app's own palette.
 */
export function paletteFromPixels(rgba, { minVividness = 0.04 } = {}) {
  const weight = new Float64Array(BUCKETS);
  let total = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const [h, s, l] = rgbToHsl(rgba[i], rgba[i + 1], rgba[i + 2]);
    // Near-black, near-white and washed-out pixels carry no hue worth using.
    const vivid = s * (1 - Math.abs(2 * l - 1));
    if (vivid < 0.08) continue;
    const bucket = Math.min(BUCKETS - 1, Math.floor((h / 360) * BUCKETS));
    weight[bucket] += vivid;
    total += vivid;
  }
  const pixels = rgba.length / 4;
  if (!pixels || total / pixels < minVividness) return null;

  // Smooth neighbouring buckets so a hue split across a boundary still wins.
  let best = 0;
  let bestScore = -1;
  for (let b = 0; b < BUCKETS; b += 1) {
    const score = weight[b] + 0.5 * (weight[(b + 1) % BUCKETS] + weight[(b + BUCKETS - 1) % BUCKETS]);
    if (score > bestScore) {
      bestScore = score;
      best = b;
    }
  }
  // Centre of the winning hue: weighted mean over the bucket and its neighbours.
  let x = 0;
  let y = 0;
  for (const offset of [-1, 0, 1]) {
    const b = (best + offset + BUCKETS) % BUCKETS;
    const angle = ((b + 0.5) / BUCKETS) * Math.PI * 2;
    x += Math.cos(angle) * weight[b];
    y += Math.sin(angle) * weight[b];
  }
  const hue = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;

  // A second colour: the next strongest hue that is far enough away, else a warm step round the wheel.
  let second = null;
  let secondScore = 0;
  for (let b = 0; b < BUCKETS; b += 1) {
    const distance = Math.min(Math.abs(b - best), BUCKETS - Math.abs(b - best));
    if (distance < 4) continue;
    if (weight[b] > secondScore) {
      secondScore = weight[b];
      second = ((b + 0.5) / BUCKETS) * 360;
    }
  }
  const hue2 = second !== null && secondScore > bestScore * 0.25 ? second : hue + 48;

  return {
    bg: hslToHex(hue, 0.5, 0.12),
    bg2: hslToHex(hue, 0.42, 0.26),
    accent: hslToHex(hue, 0.92, 0.64),
    accent2: hslToHex(hue2, 0.88, 0.68),
    ink: "#FAF8FF"
  };
}

export { rgbToHsl, hslToHex };
