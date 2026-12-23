/*
 * Fits the lyrics of a whole song onto a short clip.
 *
 * Song lyrics come with times for the original recording, but a TikTok clip is usually a slice of
 * the song, sometimes sped up or slowed down. We listen to the clip (speech recognition gives rough
 * words with times), find which lyric lines it contains, and solve for
 *     clipTime = scale * songTime + offset
 * from the lines that match. Lines the recogniser got wrong do not matter: many lines vote for the
 * same offset, and wrong guesses scatter.
 */
import { spreadWords } from "./lyrics.js";
import { placeLines } from "./lrc.js";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function normalizeText(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function bigrams(text) {
  const chars = Array.from(text.replace(/\s+/g, ""));
  const counts = new Map();
  for (let index = 0; index < chars.length - 1; index += 1) {
    const pair = chars[index] + chars[index + 1];
    counts.set(pair, (counts.get(pair) || 0) + 1);
  }
  return { counts, size: Math.max(0, chars.length - 1), length: chars.length };
}

/** 0..1, how alike two short texts are. Tolerates misspellings and different word breaks. */
export function similarity(a, b) {
  const left = typeof a === "string" ? bigrams(normalizeText(a)) : a;
  const right = typeof b === "string" ? bigrams(normalizeText(b)) : b;
  if (!left.size || !right.size) return 0;
  let overlap = 0;
  for (const [pair, count] of left.counts) {
    const other = right.counts.get(pair);
    if (other) overlap += Math.min(count, other);
  }
  return (2 * overlap) / (left.size + right.size);
}

/** Every place in the recognised words where this line seems to be sung. */
function findSpans(line, words, normalized, minSimilarity, maxPerLine) {
  const target = bigrams(normalizeText(line.text));
  if (target.length < 6) return [];

  const best = [];
  for (let from = 0; from < words.length; from += 1) {
    let joined = "";
    let winner = null;
    for (let to = from; to < words.length && to < from + 18; to += 1) {
      joined += normalized[to];
      const length = Array.from(joined).length;
      if (length < target.length * 0.6) continue;
      if (length > target.length * 1.5) break;
      const score = similarity(target, bigrams(joined));
      if (!winner || score > winner.score) winner = { from, to, score };
    }
    if (winner && winner.score >= minSimilarity) best.push(winner);
  }

  best.sort((a, b) => b.score - a.score);
  const chosen = [];
  for (const candidate of best) {
    if (chosen.length >= maxPerLine) break;
    if (chosen.some((other) => candidate.from <= other.to && candidate.to >= other.from)) continue;
    chosen.push(candidate);
  }
  return chosen;
}

function weightedMedian(values) {
  const sorted = [...values].sort((a, b) => a.value - b.value);
  const total = sorted.reduce((sum, item) => sum + item.weight, 0);
  let running = 0;
  for (const item of sorted) {
    running += item.weight;
    if (running >= total / 2) return item.value;
  }
  return sorted.length ? sorted[sorted.length - 1].value : 0;
}

/**
 * Slides a window over the offsets that each match proposes. Each lyric line counts once per window,
 * so a chorus that repeats cannot outvote the lines that appear only once.
 */
function windows(pairs, scale, width = 0.8) {
  const points = pairs.map((pair) => ({ offset: pair.clip - scale * pair.song, weight: pair.weight, index: pair.index }))
    .sort((a, b) => a.offset - b.offset);
  const found = [];
  let left = 0;
  for (let right = 0; right < points.length; right += 1) {
    while (points[right].offset - points[left].offset > width) left += 1;
    const perLine = new Map();
    for (let k = left; k <= right; k += 1) {
      const point = points[k];
      if (!perLine.has(point.index) || perLine.get(point.index) < point.weight) perLine.set(point.index, point.weight);
    }
    let weight = 0;
    for (const value of perLine.values()) weight += value;
    const inside = points.slice(left, right + 1).map((point) => ({ value: point.offset, weight: point.weight }));
    found.push({ weight, lines: perLine.size, offset: weightedMedian(inside) });
  }
  return found;
}

function vote(pairs, scale) {
  let top = { weight: 0, lines: 0, offset: 0 };
  for (const candidate of windows(pairs, scale)) if (candidate.weight > top.weight) top = candidate;
  return top;
}

/** Distinct places the clip could sit in the song, strongest first. Equal strength means it is ambiguous. */
function alternatives(pairs, scale) {
  const sorted = windows(pairs, scale).sort((a, b) => b.weight - a.weight);
  const chosen = [];
  for (const candidate of sorted) {
    if (chosen.length >= 4) break;
    if (chosen.some((other) => Math.abs(other.offset - candidate.offset) < 1.5)) continue;
    chosen.push(candidate);
  }
  return chosen.filter((candidate) => candidate.weight >= chosen[0].weight * 0.8 && candidate.lines >= 2);
}

function fitLine(pairs) {
  // Weighted least squares for clip = a * song + b.
  let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const { song, clip, weight } of pairs) {
    sw += weight;
    sx += weight * song;
    sy += weight * clip;
    sxx += weight * song * song;
    sxy += weight * song * clip;
  }
  const denominator = sw * sxx - sx * sx;
  if (pairs.length < 3 || Math.abs(denominator) < 1e-9) return null;
  const a = (sw * sxy - sx * sy) / denominator;
  return { a, b: (sy - a * sx) / sw };
}

function transformLine(line, scale, offset) {
  const map = (t) => scale * t + offset;
  return {
    ...line,
    start: map(line.start),
    end: map(line.end),
    words: line.words.map((word) => ({ ...word, start: map(word.start), end: map(word.end) }))
  };
}

/**
 * recognised: [{ text, start, end }] from the clip, songLines: parsed LRC lines (song time).
 * Returns { lines, scale, offset, matched, confidence, total, options, picked } or null when nothing fits.
 * options > 1 means the clip fits several places (a repeated chorus); pass pick to try another.
 */
export function alignToClip(recognised, songLines, { clipDuration = Infinity, minSimilarity = 0.55, pick = 0 } = {}) {
  const words = (recognised || []).filter((word) => word && normalizeText(word.text));
  if (words.length < 3 || !songLines?.length) return null;
  const normalized = words.map((word) => normalizeText(word.text).replace(/\s+/g, ""));

  const pairs = [];
  songLines.forEach((line, index) => {
    for (const span of findSpans(line, words, normalized, minSimilarity, 4)) {
      const chars = Array.from(normalizeText(line.text).replace(/\s+/g, "")).length;
      pairs.push({
        index,
        song: line.start,
        clip: words[span.from].start,
        clipEnd: words[span.to].end,
        from: span.from,
        to: span.to,
        score: span.score,
        weight: span.score * span.score * Math.min(1, chars / 24)
      });
    }
  });
  if (pairs.length < 2) return null;

  const unit = vote(pairs, 1);
  let best = { scale: 1, ...unit };
  for (let scale = 0.7; scale <= 1.451; scale += 0.025) {
    if (Math.abs(scale - 1) < 0.0125) continue;
    const result = vote(pairs, scale);
    if (result.lines >= 3 && result.weight > best.weight && result.weight > unit.weight * 1.3) best = { scale, ...result };
  }

  const options = alternatives(pairs, best.scale);
  if (!options.length) return null;
  const chosen = options[clamp(pick, 0, options.length - 1)];
  best = { scale: best.scale, ...chosen };

  const tolerance = best.scale === 1 ? 1.0 : 1.4;
  const predictedClip = (song) => best.scale * song + best.offset;
  let inliers = pairs.filter((pair) => Math.abs(pair.clip - predictedClip(pair.song)) <= tolerance);
  // One vote per lyric line, the strongest.
  const strongest = new Map();
  for (const pair of inliers) {
    const held = strongest.get(pair.index);
    if (!held || pair.weight > held.weight) strongest.set(pair.index, pair);
  }
  inliers = [...strongest.values()].sort((a, b) => a.index - b.index);
  if (inliers.length < 2) return null;

  let scale = best.scale;
  let offset;
  if (scale === 1) {
    offset = weightedMedian(inliers.map((pair) => ({ value: pair.clip - pair.song, weight: pair.weight })));
  } else {
    const fit = fitLine(inliers);
    if (fit && fit.a > 0.65 && fit.a < 1.5) {
      scale = fit.a;
      offset = fit.b;
    } else {
      offset = best.offset;
    }
  }

  const fitted = songLines.map((line) => transformLine(line, scale, offset));

  // Use the recogniser's word positions inside a line when they clearly belong to it.
  const byLine = new Map(inliers.map((pair) => [pair.index, pair]));
  const refined = fitted.map((line, index) => {
    const pair = byLine.get(index);
    if (!pair || pair.score < 0.6) return line;
    const heard = words.slice(pair.from, pair.to + 1);
    const tokens = line.text.split(/\s+/).filter(Boolean);
    const span = Math.max(0.2, line.end - line.start);
    const heardSpan = heard[heard.length - 1].end - heard[0].start;
    if (tokens.length !== heard.length || heardSpan < span * 0.65 || heardSpan > span * 1.35) return line;
    const base = heard[0].start;
    const words2 = heard.map((word, i) => {
      const startAt = line.start + clamp(((word.start - base) / heardSpan) * span, 0, span);
      const endAt = line.start + clamp(((word.end - base) / heardSpan) * span, 0, span);
      return { text: tokens[i], start: startAt, end: Math.max(startAt + 0.05, endAt) };
    });
    return { ...line, words: words2, estimated: false };
  });

  const onClip = placeLines(refined, 0, clipDuration + 0.5);
  const matchedOnClip = inliers.filter((pair) => {
    const line = fitted[pair.index];
    return line.end > 0 && line.start < clipDuration + 0.5;
  }).length;
  const confidence = matchedOnClip >= 4 || matchedOnClip >= onClip.length * 0.6 ? "tinggi" : matchedOnClip >= 2 ? "sedang" : "rendah";

  return { lines: onClip, scale, offset, matched: matchedOnClip, total: onClip.length, confidence, options: options.length, picked: clamp(pick, 0, options.length - 1) };
}

/** Plain re-spread of a line's words. Kept here so callers need only this module for alignment. */
export const respread = (line, noSpace = false) => ({ ...line, words: spreadWords(line.text, line.start, line.end, { noSpace }) });
