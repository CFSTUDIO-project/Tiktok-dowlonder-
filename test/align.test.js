import test from "node:test";
import assert from "node:assert/strict";
import { alignToClip, normalizeText, similarity } from "../src/studio/align.js";
import { parseLrc } from "../src/studio/lrc.js";

const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= eps, a + " vs " + b + " (±" + eps + ")");

const LYRICS = [
  "[00:10.00]We were walking through the city lights",
  "[00:14.00]Nobody knew what we were looking for",
  "[00:18.00]Hold on tight and don't let go",
  "[00:22.00]Tonight we're gonna burn it down",
  "[00:26.00]",
  "[00:30.00]Every heartbeat sounds like thunder",
  "[00:34.00]Running faster than the sunrise",
  "[00:38.00]Hold on tight and don't let go",
  "[00:42.00]Tonight we're gonna burn it down",
  "[00:46.00]",
  "[00:50.00]Silver rivers in the moonlight",
  "[00:54.00]Dreaming of a place to hide",
  "[00:58.00]Hold on tight and don't let go",
  "[01:02.00]Tonight we're gonna burn it down",
  "[01:06.00]"
].join("\n");

const song = parseLrc(LYRICS).lines;

/** What a recogniser might hear when the clip plays song lines [from, to) at the given speed. */
function hear(fromSongTime, toSongTime, { speed = 1, jitter = 0.2, typos = true } = {}) {
  const heard = [];
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const line of song) {
    if (line.start < fromSongTime - 0.01 || line.start >= toSongTime) continue;
    line.words.forEach((word, index) => {
      let text = word.text;
      if (typos && index % 4 === 2 && text.length > 3) text = text.slice(0, -1) + "x";
      const start = (word.start - fromSongTime) / speed + (random() - 0.5) * jitter;
      const end = (word.end - fromSongTime) / speed + (random() - 0.5) * jitter;
      heard.push({ text, start: Math.max(0, start), end: Math.max(start + 0.1, end) });
    });
  }
  return heard;
}

test("text is compared without caring about case, punctuation or accents", () => {
  assert.equal(normalizeText("  Héllo,   WORLD! "), "hello world");
  assert.ok(similarity("Hold on tight", "hold on tite") > 0.7);
  assert.ok(similarity("Hold on tight", "something else entirely") < 0.3);
  assert.equal(similarity("", "x"), 0);
});

test("finds the offset of a clip taken from the middle of the song", () => {
  const clip = hear(29, 48); // starts 29 s into the song
  const result = alignToClip(clip, song, { clipDuration: 19 });
  assert.ok(result, "should align");
  near(result.scale, 1, 1e-9);
  near(result.offset, -29, 0.6);
  assert.ok(result.matched >= 3);
  assert.equal(result.confidence, "tinggi");
  // The lines that land on the clip are the ones that were heard.
  assert.deepEqual(result.lines.map((l) => l.text.split(" ")[0]), ["Every", "Running", "Hold", "Tonight"]);
  near(result.lines[0].start, 1, 0.6);
});

test("a unique line before the repeated chorus settles which chorus it is", () => {
  const clip = hear(33, 46); // "Running faster..." then the chorus, which also appears at 18 and 58
  const result = alignToClip(clip, song, { clipDuration: 13 });
  assert.ok(result);
  near(result.offset, -33, 0.8);
  assert.equal(result.options, 1);
});

test("a clip with only chorus lines is ambiguous, and every option is offered", () => {
  const clip = hear(37, 46); // chorus only: lines at 18/22, 38/42 and 58/62 all fit
  const first = alignToClip(clip, song, { clipDuration: 9 });
  assert.ok(first);
  assert.equal(first.options, 3);
  const offsets = [0, 1, 2].map((pick) => alignToClip(clip, song, { clipDuration: 9, pick }).offset).sort((a, b) => a - b);
  near(offsets[0], -57, 1);
  near(offsets[1], -37, 1);
  near(offsets[2], -17, 1);
});

test("detects a sped up clip", () => {
  const clip = hear(9, 66, { speed: 1.25, jitter: 0.1 });
  const result = alignToClip(clip, song, { clipDuration: 60 / 1.25 });
  assert.ok(result);
  near(result.scale, 1 / 1.25, 0.04);
  near(result.offset, -9 / 1.25, 1.0);
});

test("a clip that is not the song gives nothing", () => {
  const nonsense = "completely unrelated words about cooking dinner tonight with garlic butter and fresh basil leaves".split(" ")
    .map((text, i) => ({ text, start: i * 0.5, end: i * 0.5 + 0.4 }));
  assert.equal(alignToClip(nonsense, song, { clipDuration: 10 }), null);
  assert.equal(alignToClip([], song), null);
  assert.equal(alignToClip(nonsense, []), null);
});

test("lines before the clip starts and after it ends are dropped, times are never negative", () => {
  const result = alignToClip(hear(29, 48), song, { clipDuration: 19 });
  for (const line of result.lines) {
    assert.ok(line.start >= 0);
    for (const word of line.words) assert.ok(word.start >= 0);
  }
  assert.ok(result.lines.length <= 5);
});

test("words keep recogniser timing when the counts match", () => {
  const result = alignToClip(hear(29, 48, { typos: false }), song, { clipDuration: 19 });
  const first = result.lines[0];
  assert.equal(first.estimated, false);
  assert.equal(first.words.length, first.text.split(" ").length);
});
