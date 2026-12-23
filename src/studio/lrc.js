/*
 * Reads LRC (time-synced lyrics, the format LRCLIB serves) into the studio's line model.
 * Pure functions only, so Node can test them.
 */
import { isJunkLine, moveLineStart, retimeLine, spreadWords } from "./lyrics.js";

const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/y;
const WORD_STAMP = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;

function seconds(min, sec, fraction) {
  const frac = fraction ? Number("0." + fraction) : 0;
  return Number(min) * 60 + Number(sec) + frac;
}

/** Lines such as "[Chorus]" or "(Instrumental)" mark a section, they are not sung. */
const isSectionMark = (text) => /^[[(].*[\])]$/.test(text);

/** Splits raw LRC into [{ t, text, words? }] sorted by time, plus the [offset:] tag in seconds. */
export function readLrc(raw) {
  const entries = [];
  let offset = 0;

  for (const row of String(raw || "").split(/\r?\n/)) {
    const line = row.trim();
    if (!line) continue;

    const tag = line.match(/^\[offset:\s*([+-]?\d+)\s*\]/i);
    if (tag) {
      offset = Number(tag[1]) / 1000;
      continue;
    }

    const stamps = [];
    let position = 0;
    for (;;) {
      STAMP.lastIndex = position;
      const match = STAMP.exec(line);
      if (!match) break;
      stamps.push(seconds(match[1], match[2], match[3]));
      position = STAMP.lastIndex;
    }
    if (!stamps.length) continue;

    let text = line.slice(position).trim();
    let words = null;
    if (WORD_STAMP.test(text)) {
      WORD_STAMP.lastIndex = 0;
      const parts = [];
      let last = 0;
      let match;
      while ((match = WORD_STAMP.exec(text))) {
        if (match.index > last) parts.push({ text: text.slice(last, match.index), at: null });
        parts.push({ at: seconds(match[1], match[2], match[3]), text: "" });
        last = WORD_STAMP.lastIndex;
      }
      if (last < text.length) parts.push({ text: text.slice(last), at: null });
      // A stamp applies to the text that follows it.
      words = [];
      let pendingAt = null;
      for (const part of parts) {
        if (part.at !== null) pendingAt = part.at;
        else if (part.text.trim()) {
          words.push({ text: part.text.trim(), at: pendingAt });
          pendingAt = null;
        }
      }
      text = words.map((word) => word.text).join(" ");
    }
    WORD_STAMP.lastIndex = 0;

    for (const t of stamps) entries.push({ t, text, words });
  }

  entries.sort((a, b) => a.t - b.t);
  return { entries, offset };
}

/**
 * Turns LRC text into lines. A blank or bracketed row ends the line before it, which is how
 * LRC marks an instrumental break. When a row has no end marker, the line lasts until the
 * next one but never longer than maxLine seconds.
 */
export function parseLrc(raw, { duration = 0, noSpace = false, maxLine = 8 } = {}) {
  const { entries, offset } = readLrc(raw);
  const lines = [];

  entries.forEach((entry, index) => {
    const text = entry.text.replace(/\s+/g, " ").trim();
    if (!text || isSectionMark(text) || isJunkLine(text)) return;

    const start = Math.max(0, entry.t - offset);
    const next = entries[index + 1];
    const nextTime = next ? Math.max(start, next.t - offset) : duration > start ? duration : start + 4;
    const gap = nextTime - start;
    let end = start + Math.min(gap > 1 ? gap - 0.08 : gap, maxLine);
    if (end - start < 0.4) end = start + Math.max(0.2, Math.min(0.4, gap || 0.4));

    let words;
    let estimated = true;
    if (entry.words && entry.words.length && entry.words.every((word) => word.at !== null)) {
      estimated = false;
      words = entry.words.map((word, i) => {
        const wordStart = Math.max(0, word.at - offset);
        const following = entry.words[i + 1];
        const wordEnd = following ? Math.max(wordStart + 0.05, following.at - offset) : end;
        return { text: word.text, start: wordStart, end: Math.max(wordStart + 0.05, wordEnd) };
      });
    } else {
      words = spreadWords(text, start, end, { noSpace });
    }
    if (!words.length) return;

    lines.push({
      start,
      end: words[words.length - 1].end > end ? words[words.length - 1].end : end,
      text: words.map((word) => word.text).join(noSpace ? "" : " "),
      words,
      estimated
    });
  });

  // Rows that share a timestamp, or run past the next row, must not overlap.
  for (let index = 1; index < lines.length; index += 1) {
    const previous = lines[index - 1];
    let current = lines[index];
    if (current.start < previous.start + 0.25) current = moveLineStart(current, previous.start + 0.25);
    if (previous.end > current.start - 0.02) lines[index - 1] = retimeLine(previous, previous.start, current.start - 0.02);
    lines[index] = current;
  }
  return { lines, offset, wordTiming: lines.some((line) => !line.estimated) };
}

/**
 * Moves every line by delta, then keeps only what lands on 0..limit. A line that began before the
 * clip is kept whole when enough of it is still sung (its earlier words count as already sung).
 */
export function placeLines(lines, delta, limit = Infinity) {
  const result = [];
  for (const line of lines) {
    const start = line.start + delta;
    const end = line.end + delta;
    if (start >= limit - 0.35) continue; // it would only flash on the last frame
    if (start < 0 && end < 0.6) continue;
    const cut = Math.max(0, start);
    const words = line.words.map((word) => {
      const wordStart = Math.max(0, word.start + delta);
      return { ...word, start: wordStart, end: Math.max(wordStart, word.end + delta) };
    });
    result.push({ ...line, start: cut, end: Math.max(cut + 0.2, end), words });
  }
  return result;
}

/** Shifts lines so line `index` starts at `time`, keeping only what lands on the clip. */
export function alignLineAt(lines, index, time, limit = Infinity) {
  if (!lines[index]) return lines;
  return placeLines(lines, time - lines[index].start, limit);
}
