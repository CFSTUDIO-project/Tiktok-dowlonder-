/*
 * Lyric helpers. Pure functions only (no DOM), so Node can test them.
 * A line is { start, end, text, words: [{ text, start, end }] } with times in seconds.
 */

const NO_SPACE_LANGUAGES = new Set(["ja", "zh", "yue", "th", "lo", "km", "my"]);

export const usesNoSpaces = (language) => NO_SPACE_LANGUAGES.has(String(language || "").toLowerCase());

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/* ---------- cleaning ---------- */

const JUNK_LINES = [
  /^(thanks|thank you)( so much)?( for (watching|listening))?[.!\s]*$/i,
  /^(please )?(like and )?subscribe( to (my|our|the) channel)?[.!\s]*$/i,
  /^terima kasih( telah| sudah)?( menonton| mendengarkan)?[.!\s]*$/i,
  /amara\.org/i,
  /^sub(title)?s? (by|oleh)\b/i,
  /^[^\p{L}\p{N}]*$/u
];

export function isJunkLine(text) {
  const value = String(text || "").trim();
  return !value || JUNK_LINES.some((pattern) => pattern.test(value));
}

/** Makes raw recogniser words strictly ordered and removes sound-effect tags and runaway repeats. */
export function cleanWords(rawWords, { maxWordSeconds = 1.8, maxRepeat = 8 } = {}) {
  const words = [];
  let cursor = 0;
  let skippingTag = null;
  let repeat = 0;

  for (const raw of rawWords || []) {
    let text = String(raw?.text ?? "").replace(/\s+/g, " ").trim();
    let start = Number(raw?.start);
    let end = Number(raw?.end);
    if (!text || !Number.isFinite(start)) continue;

    if (skippingTag) {
      if (text.endsWith(skippingTag)) skippingTag = null;
      continue;
    }
    if (/^[[(]/.test(text)) {
      const closer = text.startsWith("[") ? "]" : ")";
      if (!text.endsWith(closer)) skippingTag = closer;
      continue;
    }

    if (!Number.isFinite(end) || end <= start) end = start + 0.2;
    start = Math.max(start, cursor);
    end = Math.max(end, start + 0.05);
    if (end - start > maxWordSeconds) end = start + maxWordSeconds;

    const previous = words[words.length - 1];
    repeat = previous && previous.text.toLowerCase() === text.toLowerCase() ? repeat + 1 : 1;
    if (repeat > maxRepeat) continue;

    words.push({ text, start, end });
    cursor = end;
  }
  return words;
}

/* ---------- grouping ---------- */

function makeLine(words, noSpace) {
  return {
    start: words[0].start,
    end: words[words.length - 1].end,
    text: words.map((word) => word.text).join(noSpace ? "" : " "),
    words: words.map((word) => ({ ...word }))
  };
}

/** Splits a stream of timed words into display lines at pauses, punctuation and length limits. */
export function groupWords(words, { gap = 0.6, maxWords = 7, maxChars = 34, noSpace = false } = {}) {
  const lines = [];
  let current = [];
  let chars = 0;
  const flush = () => {
    if (current.length) lines.push(makeLine(current, noSpace));
    current = [];
    chars = 0;
  };

  for (const word of words) {
    const previous = current[current.length - 1];
    if (previous) {
      const tooLong = noSpace ? chars + word.text.length > maxChars : chars + word.text.length + 1 > maxChars;
      const sentenceEnd = /[.!?。！？]$/.test(previous.text) && chars >= 12;
      if (word.start - previous.end > gap || current.length >= (noSpace ? maxChars : maxWords) || tooLong || sentenceEnd) flush();
    }
    current.push(word);
    chars += word.text.length + (noSpace ? 0 : 1);
  }
  flush();
  return lines.filter((line) => !isJunkLine(line.text));
}

/* ---------- editing ---------- */

export function spreadWords(text, start, end, { noSpace = false } = {}) {
  const tokens = noSpace ? [...String(text).replace(/\s+/g, "")] : String(text).split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const weights = tokens.map((token) => Math.max(1, [...token].length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const span = Math.max(0.2, end - start);
  let cursor = start;
  return tokens.map((token, index) => {
    const wordEnd = index === tokens.length - 1 ? start + span : cursor + (span * weights[index]) / total;
    const word = { text: token, start: cursor, end: wordEnd };
    cursor = wordEnd;
    return word;
  });
}

/** Replaces a line's text but keeps its timing; the words are spread across the same span. */
export function rewriteLine(line, text, { noSpace = false } = {}) {
  const words = spreadWords(text, line.start, line.end, { noSpace });
  return { ...line, text: words.map((word) => word.text).join(noSpace ? "" : " "), words };
}

/** Moves a line to a new start/end and scales its words with it. */
export function retimeLine(line, start, end) {
  const from = line.start;
  const oldSpan = Math.max(0.001, line.end - line.start);
  const safeStart = Math.max(0, start);
  const span = Math.max(0.2, end - safeStart);
  const scale = (value) => safeStart + ((value - from) / oldSpan) * span;
  return {
    ...line,
    start: safeStart,
    end: safeStart + span,
    words: line.words.map((word) => ({ ...word, start: scale(word.start), end: scale(word.end) }))
  };
}

/** Sets only the start of a line. The end follows so the line keeps its length. */
export function moveLineStart(line, start) {
  const length = Math.max(0.2, line.end - line.start);
  return retimeLine(line, start, Math.max(0, start) + length);
}

/**
 * Puts lines in time order and makes sure none overlaps the next one. Lines that start together are
 * nudged apart. Used after a single line is moved by hand.
 */
export function fixOverlaps(lines, { gap = 0.02, minStep = 0.25 } = {}) {
  const sorted = [...lines].sort((a, b) => a.start - b.start);
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    let current = sorted[index];
    if (current.start < previous.start + minStep) {
      current = moveLineStart(current, previous.start + minStep);
      sorted[index] = current;
    }
    if (previous.end > current.start - gap) {
      sorted[index - 1] = retimeLine(previous, previous.start, Math.max(previous.start + 0.2, current.start - gap));
    }
  }
  return sorted;
}

/** Shifts every line by delta seconds, never past zero. */
export function shiftLines(lines, delta) {
  if (!lines.length) return lines;
  const applied = Math.max(delta, -Math.min(...lines.map((line) => line.start)));
  return lines.map((line) => ({
    ...line,
    start: line.start + applied,
    end: line.end + applied,
    words: line.words.map((word) => ({ ...word, start: word.start + applied, end: word.end + applied }))
  }));
}

/** Manual lyrics: one line per row, spread over the audio by length. */
export function linesFromText(text, duration, { noSpace = false } = {}) {
  const rows = String(text || "").split(/\r?\n/).map((row) => row.trim()).filter(Boolean);
  if (!rows.length) return [];
  const weights = rows.map((row) => Math.max(4, [...row].length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const span = Math.max(Number(duration) || 0, rows.length * 1.5);
  let cursor = 0;
  return rows.map((row, index) => {
    const start = cursor;
    const end = start + (span * weights[index]) / total;
    cursor = end;
    const words = spreadWords(row, start, Math.max(start + 0.4, end - 0.15), { noSpace });
    return { start, end: words.length ? words[words.length - 1].end : end, text: words.map((word) => word.text).join(noSpace ? "" : " "), words };
  });
}

export function linesToText(lines) {
  return lines.map((line) => line.text).join("\n");
}

/* ---------- playback ---------- */

/** Index of the line being sung at time t, or -1 before the first line. */
export function activeIndex(lines, t) {
  let found = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].start <= t + 0.05) found = index;
    else break;
  }
  return found;
}

/** 0..1 fill for a word at time t. */
export function wordFill(word, t) {
  if (t <= word.start) return 0;
  if (t >= word.end) return 1;
  return (t - word.start) / Math.max(0.001, word.end - word.start);
}

/* ---------- formats ---------- */

const pad = (value, size = 2) => String(value).padStart(size, "0");

export function formatClock(seconds, decimals = 1) {
  const safe = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return minutes + ":" + rest.toFixed(decimals).padStart(decimals ? 3 + decimals : 2, "0");
}

/** Accepts "83", "1:23" or "1:23.4". Returns seconds, or null when it cannot be read. */
export function parseClock(value) {
  const text = String(value ?? "").trim().replace(",", ".");
  if (!text) return null;
  const parts = text.split(":");
  if (parts.length > 3 || parts.some((part) => !/^\d+(\.\d+)?$/.test(part))) return null;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

/** Subtitle cues: each line ends before the next one starts. */
function cues(lines, tail = 0.4) {
  return lines.map((line, index) => {
    const next = lines[index + 1];
    const limit = next ? next.start - 0.02 : Infinity;
    const end = Math.max(line.start + 0.3, Math.min(line.end + tail, limit));
    return { start: line.start, end, text: line.text };
  });
}

function srtTime(seconds) {
  const total = Math.max(0, Math.round(seconds * 1000));
  return pad(Math.floor(total / 3_600_000)) + ":" + pad(Math.floor(total / 60_000) % 60) + ":" + pad(Math.floor(total / 1000) % 60) + "," + pad(total % 1000, 3);
}

export function toSrt(lines) {
  return cues(lines).map((cue, index) => (index + 1) + "\n" + srtTime(cue.start) + " --> " + srtTime(cue.end) + "\n" + cue.text + "\n").join("\n");
}

function lrcTime(seconds) {
  const centis = Math.max(0, Math.round(seconds * 100));
  return pad(Math.floor(centis / 6000)) + ":" + pad(Math.floor(centis / 100) % 60) + "." + pad(centis % 100);
}

export function toLrc(lines, { title = "" } = {}) {
  const header = title ? "[ti:" + String(title).replace(/[\r\n[\]]/g, " ").trim() + "]\n" : "";
  return header + lines.map((line) => "[" + lrcTime(line.start) + "]" + line.text).join("\n") + "\n";
}

export function toTxt(lines) {
  return linesToText(lines) + "\n";
}

/* ---------- audio ---------- */

export function windowRms(samples, from, to) {
  const start = Math.max(0, from);
  const end = Math.min(samples.length, to);
  if (end <= start) return 0;
  let sum = 0;
  for (let index = start; index < end; index += 1) sum += samples[index] * samples[index];
  return Math.sqrt(sum / (end - start));
}

/**
 * Cuts audio into pieces no longer than maxSeconds, always at the quietest moment near the end
 * of each piece so words are not chopped in half. Returns [[startSample, endSample], ...].
 */
export function planChunks(samples, sampleRate, { maxSeconds = 29, searchSeconds = 6, minSeconds = 8 } = {}) {
  const max = Math.floor(maxSeconds * sampleRate);
  const search = Math.floor(searchSeconds * sampleRate);
  const min = Math.floor(minSeconds * sampleRate);
  const frame = Math.max(1, Math.floor(sampleRate * 0.05));
  const pieces = [];
  let start = 0;

  while (start < samples.length) {
    if (samples.length - start <= max) {
      pieces.push([start, samples.length]);
      break;
    }
    const target = start + max;
    const low = Math.max(start + min, target - search);
    let best = target;
    let quietest = Infinity;
    for (let at = low; at + frame <= target; at += frame) {
      const level = windowRms(samples, at, at + frame);
      if (level < quietest) {
        quietest = level;
        best = at + Math.floor(frame / 2);
      }
    }
    pieces.push([start, best]);
    start = best;
  }
  return pieces;
}

export function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset, value) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index += 1) {
    const value = clamp(samples[index], -1, 1);
    view.setInt16(44 + index * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }
  return buffer;
}

/** Adds an offset (seconds) to words returned for one chunk. */
export function offsetWords(words, offset) {
  return (words || []).map((word) => ({ ...word, start: word.start + offset, end: word.end + offset }));
}
