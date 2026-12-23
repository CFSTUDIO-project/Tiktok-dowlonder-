/*
 * Draws one lyric frame on a canvas, for the live preview and for the exported video.
 *
 * Every pixel is a pure function of (state, time). Nothing is remembered between frames, so
 * preview, scrubbing and export always agree, and a seek never leaves something half animated.
 *
 * Four looks, each with its own motion:
 *   gulir     a list that scrolls to the sung line, warm light taken from the cover
 *   kinetik   one line at a time, big words that pop in, flat colour that wipes between lines
 *   piringan  a spinning record on top, the sung line below
 *   video     the original video with a caption on it
 */
import { wordFill } from "./lyrics.js";

export const RATIOS = {
  "9:16": [540, 960],
  "1:1": [720, 720],
  "16:9": [960, 540]
};

export const THEMES = {
  gulir: { label: "Gulir", note: "Daftar lirik bergulir halus, warna dari sampul" },
  kinetik: { label: "Kinetik", note: "Kata muncul besar, warna latar berganti tiap baris" },
  piringan: { label: "Piringan", note: "Piringan hitam berputar di atas lirik" },
  video: { label: "Di atas video", note: "Teks di atas video aslinya" }
};
export const DEFAULT_THEME = "gulir";

export const BRAND = { bg: "#17123D", bg2: "#30286F", accent: "#FFD447", accent2: "#FF6FA8", ink: "#FAF8FF", mint: "#5EF0C2" };

/* ---------- small maths ---------- */

export const clamp01 = (value) => Math.min(1, Math.max(0, value));
export const lerp = (from, to, amount) => from + (to - from) * amount;
export const easeOutCubic = (t) => 1 - (1 - t) ** 3;
export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const easeOutBack = (t, overshoot = 1.70158) => 1 + (overshoot + 1) * (t - 1) ** 3 + overshoot * (t - 1) ** 2;
export const smooth = (low, high, value) => {
  const t = clamp01((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};

export function hexToRgb(hex) {
  const value = String(hex).replace("#", "");
  const full = value.length === 3 ? value.replace(/./g, "$&$&") : value.padEnd(6, "0");
  const number = parseInt(full.slice(0, 6), 16) || 0;
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
}
export const rgba = (hex, alpha) => {
  const [r, g, b] = hexToRgb(hex);
  return "rgba(" + r + "," + g + "," + b + "," + clamp01(alpha).toFixed(3) + ")";
};
export function mix(hexA, hexB, amount) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const channel = (index) => Math.round(lerp(a[index], b[index], clamp01(amount))).toString(16).padStart(2, "0");
  return "#" + channel(0) + channel(1) + channel(2);
}

/* ---------- timing ---------- */

/** Scroll position in line units. Eases from one line to the next just before the next one starts. */
export function floatIndex(lines, t, lead = 0.32, duration = 0.6) {
  let target = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].start - lead <= t) target = index;
    else break;
  }
  if (target <= 0) return 0;
  const progress = clamp01((t - (lines[target].start - lead)) / duration);
  return target - 1 + easeInOutCubic(progress);
}

/** How far a line has come in (enter) and gone out (exit), 0..1, for looks that show one line at a time. */
export function lineVisibility(lines, index, t, { lead = 0.3, enterDuration = 0.35, hold = 0.9, exitDuration = 0.3 } = {}) {
  const line = lines[index];
  const next = lines[index + 1];
  const leaveAt = Math.min(line.end + hold, next ? next.start - lead : Infinity);
  const enter = clamp01((t - (line.start - lead)) / enterDuration);
  const exit = clamp01((t - leaveAt) / exitDuration);
  return { enter, exit, visible: enter > 0 && exit < 1 };
}

/* ---------- text ---------- */

const FONT_STACK = '"Bricolage Grotesque", "Plus Jakarta Sans", system-ui, sans-serif';
const fontOf = (weight, size) => weight + " " + Math.round(size) + "px " + FONT_STACK;

/** Splits words into rows that fit maxWidth. measure(text) must return the pixel width of text. */
export function layoutRows(words, maxWidth, measure, { noSpace = false, extraGap = 0 } = {}) {
  const gap = noSpace ? 0 : measure(" ") + extraGap;
  const rows = [];
  let row = [];
  let rowWidth = 0;
  for (const word of words) {
    const width = measure(word.text);
    const needed = row.length ? gap + width : width;
    if (row.length && rowWidth + needed > maxWidth) {
      rows.push({ items: row, width: rowWidth });
      row = [];
      rowWidth = 0;
    }
    const x = row.length ? rowWidth + gap : 0;
    row.push({ word, x, width });
    rowWidth = x + width;
  }
  if (row.length) rows.push({ items: row, width: rowWidth });
  return rows;
}

let epoch = 0;
/** Call after web fonts finish loading, so rows measured with a fallback font are measured again. */
export const resetTextCache = () => { epoch += 1; };
const rowCache = new WeakMap();

function rowsFor(ctx, line, size, weight, maxWidth, noSpace, extraGap = 0) {
  const key = epoch + "|" + Math.round(size) + "|" + weight + "|" + Math.round(maxWidth) + "|" + (noSpace ? 1 : 0) + "|" + Math.round(extraGap);
  let perLine = rowCache.get(line);
  if (!perLine) {
    perLine = new Map();
    rowCache.set(line, perLine);
  }
  let rows = perLine.get(key);
  if (!rows) {
    ctx.font = fontOf(weight, size);
    rows = layoutRows(line.words, maxWidth, (text) => ctx.measureText(text).width, { noSpace, extraGap });
    perLine.set(key, rows);
  }
  return rows;
}

/** The biggest size, down from `start`, at which the line fits in maxRows rows and maxHeight, with no word poking out. */
function fitSize(ctx, line, { start, min, maxWidth, maxRows, maxHeight, weight, spacing, noSpace }) {
  let size = start;
  for (;;) {
    const rows = rowsFor(ctx, line, size, weight, maxWidth, noSpace);
    const fits = rows.length <= maxRows && rows.length * size * spacing <= maxHeight && rows.every((row) => row.width <= maxWidth);
    if (fits || size <= min) return { size: Math.max(size, min), rows };
    size *= 0.93;
  }
}

/** Fills text with a soft left-to-right sweep: lit up to `fill`, dim after. */
function sweepText(ctx, text, x, y, width, fill, lit, dim, soft = 0.14) {
  if (fill <= 0.001) {
    ctx.fillStyle = dim;
  } else if (fill >= 0.999) {
    ctx.fillStyle = lit;
  } else {
    const gradient = ctx.createLinearGradient(x, 0, x + Math.max(1, width), 0);
    const low = Math.max(0, fill - soft / 2);
    const high = Math.min(1, fill + soft / 2);
    gradient.addColorStop(0, lit);
    gradient.addColorStop(low, lit);
    gradient.addColorStop(high, dim);
    gradient.addColorStop(1, dim);
    ctx.fillStyle = gradient;
  }
  ctx.fillText(text, x, y);
}

const BLUR_OK = (ctx) => typeof ctx.filter === "string";

/* ---------- shared pieces ---------- */

function coverFit(ctx, source, W, H, alpha = 1) {
  const width = source.videoWidth || source.naturalWidth || source.width;
  const height = source.videoHeight || source.naturalHeight || source.height;
  if (!width || !height) return false;
  const scale = Math.max(W / width, H / height);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(source, (W - width * scale) / 2, (H - height * scale) / 2, width * scale, height * scale);
  ctx.restore();
  return true;
}

/** The small record that is the app's mark. Rings leave it each time a new line starts. */
function drawMark(ctx, cx, cy, r, st, ripples = true) {
  const { time: t, palette: P, lines } = st;
  if (ripples) {
    ctx.save();
    ctx.lineWidth = Math.max(1.5, r * 0.07);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const age = t - lines[index].start;
      if (age < 0) continue;
      if (age > 1.6) break;
      const progress = age / 1.6;
      ctx.strokeStyle = rgba(P.accent, 0.3 * (1 - progress) ** 1.6);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.15 + easeOutCubic(progress) * r * 9, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = "#0B0820";
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = Math.max(1, r * 0.05);
  for (const factor of [0.9, 0.78, 0.66]) {
    ctx.beginPath();
    ctx.arc(0, 0, r * factor, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.rotate(t * 1.4);
  ctx.fillStyle = P.accent;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#0B0820";
  ctx.beginPath();
  ctx.arc(r * 0.24, 0, r * 0.07, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.06, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawTitle(ctx, x, y, u, st, align = "left") {
  if (!st.title) return;
  const { palette: P } = st;
  ctx.save();
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.font = fontOf(700, u * 0.034);
  ctx.fillStyle = rgba(P.ink, 0.92);
  ctx.fillText(clip(ctx, st.title, u * 0.62), x, y);
  if (st.artist) {
    ctx.font = fontOf(500, u * 0.027);
    ctx.fillStyle = rgba(P.ink, 0.55);
    ctx.fillText(clip(ctx, st.artist, u * 0.62), x, y + u * 0.043);
  }
  ctx.restore();
}

function clip(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let value = text;
  while (value.length > 1 && ctx.measureText(value + "…").width > maxWidth) value = value.slice(0, -1);
  return value.trimEnd() + "…";
}

/** Which lines can be on screen at t: the few around the one being sung. */
function around(lines, t, lead, before = 3, after = 1) {
  let anchor = 0;
  while (anchor < lines.length && lines[anchor].start - lead <= t) anchor += 1;
  return [Math.max(0, anchor - before), Math.min(lines.length, anchor + after)];
}

/* ---------- look 1: gulir ---------- */

function gulirBackground(ctx, W, H, st) {
  const { time: t, palette: P } = st;
  ctx.fillStyle = P.bg;
  ctx.fillRect(0, 0, W, H);
  if (st.backdrop) coverFit(ctx, st.backdrop, W, H, 0.55);

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const blobs = [
    [P.accent2, 0.3, 0.26, 0.0, 0.8],
    [P.accent, 0.5, 0.19, 2.1, 0.7],
    [P.bg2, 0.8, 0.55, 4.2, 1.0]
  ];
  for (const [color, speed, alpha, phase, size] of blobs) {
    const x = W * (0.5 + 0.38 * Math.sin(t * speed * 0.35 + phase));
    const y = H * (0.4 + 0.3 * Math.cos(t * speed * 0.3 + phase * 1.3));
    const radius = Math.max(W, H * 0.7) * size;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, rgba(color, alpha));
    glow.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();

  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, rgba(P.bg, 0.15));
  shade.addColorStop(0.6, rgba(P.bg, 0.25));
  shade.addColorStop(1, rgba(P.bg, 0.85));
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
}

function drawGulir(ctx, W, H, st, u) {
  const { lines, time: t, palette: P, noSpace } = st;
  gulirBackground(ctx, W, H, st);

  const wide = W / H > 1.25;
  const squareish = !wide && W / H > 0.8;
  const size = u * (wide ? 0.1 : squareish ? 0.074 : 0.088);
  const weight = 800;
  const left = W * 0.08;
  const maxWidth = Math.min(W * 0.84, u * 1.3);
  const lineHeight = size * 1.12;
  const gap = size * 0.62;
  const anchorY = H * (wide ? 0.5 : squareish ? 0.48 : 0.4);
  const headerBottom = H * 0.07 + u * 0.075;

  drawMark(ctx, W - left - u * 0.045, H * 0.07, u * 0.045, st);
  drawTitle(ctx, left, H * 0.07 - u * 0.012, u, st);

  const rowSets = lines.map((line) => rowsFor(ctx, line, size, weight, maxWidth, noSpace));
  const centers = [];
  let cursor = 0;
  rowSets.forEach((rows) => {
    const height = rows.length * lineHeight;
    centers.push(cursor + height / 2);
    cursor += height + gap;
  });

  const position = floatIndex(lines, t);
  const base = Math.floor(position);
  const fraction = position - base;
  const camera = lerp(centers[base], centers[Math.min(base + 1, lines.length - 1)], fraction);
  const blurOn = BLUR_OK(ctx);

  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  for (let index = Math.max(0, base - 3); index <= Math.min(lines.length - 1, base + 5); index += 1) {
    const distance = Math.abs(index - position);
    const rows = rowSets[index];
    const height = rows.length * lineHeight;
    const centerY = anchorY + (centers[index] - camera);
    const scale = lerp(1, 0.74, smooth(0, 1.25, distance));
    if (centerY + (height * scale) / 2 < -size || centerY - (height * scale) / 2 > H + size) continue;

    const lit = mix(P.accent, P.ink, smooth(0.15, 1.0, distance));
    const dim = rgba(P.ink, 0.42);
    // Lines that scroll up under the title chip fade out instead of colliding with it.
    const underHeader = smooth(headerBottom - size * 0.4, headerBottom + size * 0.8, centerY - (height * scale) / 2 + size * 0.5);
    if (underHeader <= 0.01) continue;
    ctx.save();
    ctx.translate(left, centerY);
    ctx.scale(scale, scale);
    ctx.globalAlpha = lerp(1, 0.26, smooth(0, 1.8, distance)) * underHeader;
    const blur = blurOn ? Math.min(6, Math.max(0, distance - 0.4) * 3.5) : 0;
    if (blur > 0.3) ctx.filter = "blur(" + blur.toFixed(1) + "px)";
    ctx.font = fontOf(weight, size);
    rows.forEach((row, rowIndex) => {
      const y = -height / 2 + (rowIndex + 0.5) * lineHeight;
      for (const item of row.items) {
        const fill = wordFill(item.word, t);
        const sung = fill > 0 && fill < 1 && distance < 0.6 ? Math.sin(Math.PI * fill) : 0;
        sweepText(ctx, item.word.text, item.x, y - sung * size * 0.045, item.width, fill, lit, dim);
      }
    });
    ctx.restore();
  }
}

/* ---------- look 2: kinetik ---------- */

const SCHEMES = [
  { bg: "#FFD447", ink: "#17123D", pop: "#FF6FA8", dim: "rgba(23,18,61,0.22)" },
  { bg: "#17123D", ink: "#FAF8FF", pop: "#FFD447", dim: "rgba(250,248,255,0.22)" },
  { bg: "#FF6FA8", ink: "#17123D", pop: "#FAF8FF", dim: "rgba(23,18,61,0.24)" },
  { bg: "#5EF0C2", ink: "#17123D", pop: "#FF6FA8", dim: "rgba(23,18,61,0.22)" },
  { bg: "#30286F", ink: "#FAF8FF", pop: "#5EF0C2", dim: "rgba(250,248,255,0.22)" }
];
const ORIGINS = [[0.08, 0.92], [0.92, 0.12], [0.1, 0.18], [0.9, 0.86]];
const INTRO = { bg: BRAND.bg, ink: BRAND.ink, pop: BRAND.accent, dim: "rgba(250,248,255,0.22)" };

function schemeAt(index) {
  return index < 0 ? INTRO : SCHEMES[index % SCHEMES.length];
}

function drawKinetik(ctx, W, H, st, u) {
  const { lines, time: t, noSpace } = st;
  const lead = 0.34;

  let current = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].start - lead <= t) current = index;
    else break;
  }
  const wipe = current >= 0 ? easeInOutCubic(clamp01((t - (lines[current].start - lead)) / 0.46)) : 1;
  const previous = schemeAt(current - 1);
  const active = schemeAt(current);

  ctx.fillStyle = previous.bg;
  ctx.fillRect(0, 0, W, H);

  const left = W * 0.08;
  const maxWidth = W * (W / H > 1.25 ? 0.78 : 0.84);
  const weight = 800;
  const paintLine = (index, scheme, exit) => {
    const line = lines[index];
    const { size, rows } = fitSize(ctx, line, {
      start: u * 0.2, min: u * 0.07, maxWidth, maxRows: 5, maxHeight: H * 0.6, weight, spacing: 1.02, noSpace
    });
    const lineHeight = size * 1.02;
    const height = rows.length * lineHeight;
    const longest = line.words.reduce((best, word, i) => (word.text.length > line.words[best].text.length ? i : best), 0);
    ctx.save();
    ctx.globalAlpha = 1 - exit;
    ctx.translate(0, -exit * H * 0.05);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    rows.forEach((row, rowIndex) => {
      const y = H * 0.47 - height / 2 + (rowIndex + 0.5) * lineHeight;
      for (const item of row.items) {
        const word = item.word;
        const appear = clamp01((t - (word.start - 0.06)) / 0.32);
        const x = left + item.x;
        ctx.font = fontOf(weight, size);
        if (appear <= 0) {
          ctx.lineWidth = Math.max(1.5, size * 0.018);
          ctx.strokeStyle = scheme.dim;
          ctx.strokeText(word.text, x, y);
          continue;
        }
        const pop = lerp(0.55, 1, easeOutBack(appear));
        const sung = t >= word.start && t < word.end ? 1 + 0.05 * Math.sin(Math.PI * wordFill(word, t)) : 1;
        const isLongest = line.words[longest] === word;
        ctx.save();
        ctx.translate(x + item.width / 2, y + (1 - easeOutCubic(appear)) * size * 0.3);
        ctx.scale(pop * sung, pop * sung);
        ctx.globalAlpha = (1 - exit) * smooth(0, 0.4, appear);
        ctx.fillStyle = isLongest && appear > 0.6 ? scheme.pop : scheme.ink;
        ctx.fillText(word.text, -item.width / 2, 0);
        ctx.restore();
      }
    });
    ctx.restore();
  };

  // The line that is leaving shows on the old colour until the new colour wipes over it.
  if (current >= 1) {
    const leaving = lineVisibility(lines, current - 1, t, { lead, hold: 1.1, exitDuration: 0.35 });
    if (leaving.exit < 1) paintLine(current - 1, previous, leaving.exit);
  }

  if (wipe < 1) {
    const [ox, oy] = ORIGINS[Math.max(0, current) % ORIGINS.length];
    ctx.save();
    ctx.fillStyle = active.bg;
    ctx.beginPath();
    ctx.arc(W * ox, H * oy, wipe * Math.hypot(W, H), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    ctx.fillStyle = active.bg;
    ctx.fillRect(0, 0, W, H);
  }

  if (current >= 0) {
    const { exit } = lineVisibility(lines, current, t, { lead, hold: 1.1, exitDuration: 0.35 });
    paintLine(current, active, exit);
  }

  // The mark sits in a corner and keeps time.
  drawMark(ctx, W - W * 0.08 - u * 0.04, H - H * 0.06, u * 0.04, { ...st, palette: { ...st.palette, accent: active.pop } }, false);
}

/* ---------- look 3: piringan ---------- */

function drawRecord(ctx, cx, cy, R, st) {
  const { time: t, palette: P, lines } = st;

  // Rings that leave the record on every new line.
  ctx.save();
  ctx.lineWidth = Math.max(1.5, R * 0.025);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const age = t - lines[index].start;
    if (age < 0) continue;
    if (age > 1.8) break;
    const progress = age / 1.8;
    ctx.strokeStyle = rgba(P.accent, 0.34 * (1 - progress) ** 1.5);
    ctx.beginPath();
    ctx.arc(cx, cy, R * (1.02 + easeOutCubic(progress) * 0.75), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = "rgba(0,0,0,0.5)";
  ctx.shadowBlur = R * 0.25;
  ctx.shadowOffsetY = R * 0.08;
  ctx.fillStyle = "#0B0820";
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = "transparent";

  ctx.lineWidth = 1;
  for (let ring = 0; ring < 14; ring += 1) {
    ctx.strokeStyle = "rgba(255,255,255," + (ring % 3 === 0 ? 0.1 : 0.045) + ")";
    ctx.beginPath();
    ctx.arc(0, 0, R * (0.42 + ring * 0.04), 0, Math.PI * 2);
    ctx.stroke();
  }
  if (typeof ctx.createConicGradient === "function") {
    const sheen = ctx.createConicGradient(-0.8, 0, 0);
    sheen.addColorStop(0, "rgba(255,255,255,0)");
    sheen.addColorStop(0.03, "rgba(255,255,255,0.16)");
    sheen.addColorStop(0.07, "rgba(255,255,255,0)");
    sheen.addColorStop(0.5, "rgba(255,255,255,0)");
    sheen.addColorStop(0.53, "rgba(255,255,255,0.12)");
    sheen.addColorStop(0.57, "rgba(255,255,255,0)");
    sheen.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sheen;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.fill();
  }

  // Label: turns with the record.
  ctx.rotate(t * 1.4);
  const labelR = R * 0.37;
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, labelR, 0, Math.PI * 2);
  ctx.clip();
  const hasCover = Boolean(st.cover);
  ctx.fillStyle = P.accent;
  ctx.fillRect(-labelR, -labelR, labelR * 2, labelR * 2);
  if (hasCover) {
    const width = st.cover.videoWidth || st.cover.naturalWidth || st.cover.width;
    const height = st.cover.videoHeight || st.cover.naturalHeight || st.cover.height;
    if (width && height) {
      const scale = (labelR * 2) / Math.min(width, height);
      ctx.drawImage(st.cover, -width * scale / 2, -height * scale / 2, width * scale, height * scale);
    }
  } else {
    ctx.fillStyle = rgba("#0B0820", 0.85);
    ctx.beginPath();
    ctx.arc(labelR * 0.58, 0, labelR * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-labelR * 0.58, 0, labelR * 0.12, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.lineWidth = Math.max(1, R * 0.012);
  ctx.beginPath();
  ctx.arc(0, 0, labelR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#0B0820";
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.04, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawTonearm(ctx, pivotX, pivotY, cx, cy, R, progress) {
  const radius = R * (0.93 - 0.52 * clamp01(progress));
  const angle = -0.62;
  const needleX = cx + radius * Math.cos(angle);
  const needleY = cy + radius * Math.sin(angle);
  ctx.save();
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(250,248,255,0.72)";
  ctx.lineWidth = Math.max(2, R * 0.045);
  ctx.beginPath();
  ctx.moveTo(pivotX, pivotY);
  ctx.lineTo(needleX, needleY);
  ctx.stroke();
  ctx.fillStyle = "#30286F";
  ctx.beginPath();
  ctx.arc(pivotX, pivotY, R * 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(250,248,255,0.9)";
  ctx.beginPath();
  ctx.arc(pivotX, pivotY, R * 0.04, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#0B0820";
  ctx.beginPath();
  ctx.arc(needleX, needleY, R * 0.035, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPiringan(ctx, W, H, st, u) {
  const { lines, time: t, palette: P, noSpace, duration } = st;
  ctx.fillStyle = P.bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.5, H * 0.3, 0, W * 0.5, H * 0.3, Math.max(W, H) * 0.7);
  glow.addColorStop(0, rgba(P.bg2, 0.9));
  glow.addColorStop(1, rgba(P.bg2, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const wide = W / H > 1.25;
  const squareish = !wide && W / H > 0.8;
  const R = wide ? H * 0.3 : squareish ? u * 0.2 : u * 0.28;
  const cx = wide ? W * 0.26 : W / 2;
  const cy = wide ? H * 0.5 : squareish ? H * 0.24 : H * 0.29;
  const progress = duration > 0 ? t / duration : 0;
  drawRecord(ctx, cx, cy, R, st);
  drawTonearm(ctx, wide ? W * 0.46 : W * 0.88, wide ? H * 0.12 : H * 0.07, cx, cy, R, progress);

  drawTitle(ctx, cx, cy + R + u * 0.075, u, st, "center");

  const areaX = wide ? W * 0.52 : W * 0.5;
  const areaWidth = wide ? W * 0.42 : W * 0.84;
  const areaY = wide ? H * 0.5 : H * 0.73;
  const align = wide ? "left" : "center";
  const size = u * (wide ? 0.07 : squareish ? 0.06 : 0.072);
  const weight = 800;
  const lineHeight = size * 1.14;
  const options = { lead: 0.3, enterDuration: 0.4, hold: 1.0, exitDuration: 0.3 };

  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const [from, to] = around(lines, t, options.lead);
  let activeHeight = 0;
  for (let index = from; index < to; index += 1) {
    const { enter, exit, visible } = lineVisibility(lines, index, t, options);
    if (!visible) continue;
    const rows = rowsFor(ctx, lines[index], size, weight, areaWidth, noSpace);
    const height = rows.length * lineHeight;
    if (exit === 0) activeHeight = Math.max(activeHeight, height);
    const rise = (1 - easeOutCubic(enter)) * H * 0.05;
    const lift = easeInOutCubic(exit) * H * 0.045;
    ctx.save();
    ctx.globalAlpha = smooth(0, 0.8, enter) * (1 - exit);
    ctx.font = fontOf(weight, size);
    rows.forEach((row, rowIndex) => {
      const y = areaY - height / 2 + (rowIndex + 0.5) * lineHeight + rise - lift;
      const startX = align === "center" ? areaX - row.width / 2 : areaX;
      for (const item of row.items) {
        sweepText(ctx, item.word.text, startX + item.x, y, item.width, wordFill(item.word, t), P.accent, rgba(P.ink, 0.38));
      }
    });
    ctx.restore();
  }

  // A glimpse of what comes next, small and quiet.
  const upcoming = lines.find((line) => line.start > t + 0.25);
  if (upcoming && activeHeight > 0) {
    const small = size * 0.58;
    const rows = rowsFor(ctx, upcoming, small, 700, areaWidth, noSpace);
    ctx.save();
    ctx.font = fontOf(700, small);
    ctx.fillStyle = rgba(P.ink, 0.3);
    const top = areaY + activeHeight / 2 + small * 1.3;
    const row = rows[0];
    const startX = align === "center" ? areaX - row.width / 2 : areaX;
    for (const item of row.items) ctx.fillText(item.word.text, startX + item.x, top);
    ctx.restore();
  }
}

/* ---------- look 4: video ---------- */

function drawVideoLook(ctx, W, H, st, u) {
  const { lines, time: t, palette: P, video, noSpace } = st;
  ctx.fillStyle = "#06040f";
  ctx.fillRect(0, 0, W, H);
  if (video && video.readyState >= 2 && video.videoWidth) coverFit(ctx, video, W, H);
  else if (st.backdrop) coverFit(ctx, st.backdrop, W, H, 0.7);

  const shade = ctx.createLinearGradient(0, H * 0.4, 0, H);
  shade.addColorStop(0, "rgba(6,4,15,0)");
  shade.addColorStop(1, "rgba(6,4,15,0.78)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, H * 0.4, W, H * 0.6);

  const size = u * 0.074;
  const weight = 800;
  const maxWidth = W * 0.84;
  const lineHeight = size * 1.16;
  const baseY = H * 0.78;
  const options = { lead: 0.2, enterDuration: 0.25, hold: 0.7, exitDuration: 0.22 };

  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.lineJoin = "round";
  const [from, to] = around(lines, t, options.lead, 2, 1);
  for (let index = from; index < to; index += 1) {
    const { enter, exit, visible } = lineVisibility(lines, index, t, options);
    if (!visible) continue;
    const rows = rowsFor(ctx, lines[index], size, weight, maxWidth, noSpace, size * 0.1);
    const height = rows.length * lineHeight;
    ctx.save();
    ctx.globalAlpha = smooth(0, 1, enter) * (1 - exit);
    ctx.font = fontOf(weight, size);
    rows.forEach((row, rowIndex) => {
      const y = baseY - height / 2 + (rowIndex + 0.5) * lineHeight + (1 - easeOutCubic(enter)) * size * 0.4 - exit * size * 0.3;
      const startX = (W - row.width) / 2;
      for (const item of row.items) {
        const word = item.word;
        const fill = wordFill(word, t);
        const active = fill > 0 && fill < 1;
        const bump = active ? 1 + 0.09 * Math.sin(Math.PI * fill) : 1;
        ctx.save();
        ctx.translate(startX + item.x + item.width / 2, y);
        ctx.scale(bump, bump);
        ctx.lineWidth = size * 0.13;
        ctx.strokeStyle = "rgba(6,4,15,0.85)";
        ctx.strokeText(word.text, -item.width / 2, 0);
        ctx.fillStyle = fill >= 1 ? "#FFFFFF" : active ? P.accent : "rgba(255,255,255,0.62)";
        ctx.fillText(word.text, -item.width / 2, 0);
        ctx.restore();
      }
    });
    ctx.restore();
  }
}

/* ---------- entry ---------- */

const LOOKS = { gulir: drawGulir, kinetik: drawKinetik, piringan: drawPiringan, video: drawVideoLook };

function drawIdle(ctx, W, H, st, u) {
  const { palette: P } = st;
  ctx.fillStyle = P.bg;
  ctx.fillRect(0, 0, W, H);
  drawMark(ctx, W / 2, H * 0.42, u * 0.12, { ...st, lines: [] }, false);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = fontOf(600, u * 0.046);
  ctx.fillStyle = rgba(P.ink, 0.6);
  ctx.fillText(st.idleText || "Lirik muncul di sini", W / 2, H * 0.42 + u * 0.2);
}

/**
 * state: { lines, time, duration, theme, video, noSpace, palette, title, artist, cover, backdrop }
 * cover and backdrop are same-origin images or canvases (a cross-origin one would block export).
 */
export function drawLyricFrame(ctx, W, H, state) {
  const palette = { ...BRAND, ...(state.palette || {}) };
  const st = { lines: [], time: 0, duration: 0, noSpace: false, ...state, palette };
  const u = Math.min(W, H) * (H > W ? 1 : 0.9);
  const look = LOOKS[st.theme] || LOOKS[DEFAULT_THEME];

  ctx.save();
  ctx.clearRect(0, 0, W, H);
  if (!st.lines.length) drawIdle(ctx, W, H, st, u);
  else look(ctx, W, H, st, u);
  ctx.restore();
}
