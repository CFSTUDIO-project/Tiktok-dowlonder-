import test from "node:test";
import assert from "node:assert/strict";
import { alignLineAt, parseLrc, placeLines, readLrc } from "../src/studio/lrc.js";

const near = (a, b, eps = 0.011) => assert.ok(Math.abs(a - b) <= eps, a + " vs " + b);

const SAMPLE = [
  "[ar:Someone]",
  "[ti:Some Song]",
  "[length: 03:00]",
  "[00:12.50] First line here",
  "[00:16.00]Second line",
  "[00:19.20]",
  "[00:30.5] After the break",
  "[01:05.123]Third decimal"
].join("\r\n");

test("reads minutes, seconds and any number of decimals", () => {
  const { entries } = readLrc(SAMPLE);
  assert.deepEqual(entries.map((e) => e.t), [12.5, 16, 19.2, 30.5, 65.123]);
  assert.equal(entries[0].text, "First line here");
});

test("metadata tags are not lines", () => {
  const { entries } = readLrc("[ar:X]\n[by:Y]\n[00:01.00]Hi");
  assert.equal(entries.length, 1);
});

test("a blank row ends the line before it, so an instrumental break is not sung", () => {
  const { lines } = parseLrc(SAMPLE);
  assert.equal(lines.length, 4);
  near(lines[1].start, 16);
  near(lines[1].end, 19.2 - 0.08);
  near(lines[2].start, 30.5);
});

test("without an end marker a line lasts at most maxLine seconds", () => {
  const { lines } = parseLrc("[00:00.00]Early\n[01:00.00]Late", { maxLine: 8 });
  near(lines[0].end - lines[0].start, 8);
});

test("a line that ends before the next one with a short gap keeps the gap", () => {
  const { lines } = parseLrc("[00:10.00]a b c\n[00:12.00]d e f");
  near(lines[0].end, 11.92);
});

test("words are spread across the line and flagged as estimated", () => {
  const { lines, wordTiming } = parseLrc("[00:10.00]one two three\n[00:14.00]four");
  assert.equal(wordTiming, false);
  assert.equal(lines[0].estimated, true);
  assert.equal(lines[0].words.length, 3);
  near(lines[0].words[0].start, 10);
  assert.ok(lines[0].words[2].end <= lines[0].end + 1e-9);
});

test("several timestamps on one row repeat the line", () => {
  const { lines } = parseLrc("[00:10.00][00:50.00]Chorus line\n[00:20.00]Verse");
  assert.deepEqual(lines.map((l) => [Math.round(l.start), l.text]), [[10, "Chorus line"], [20, "Verse"], [50, "Chorus line"]]);
});

test("the offset tag moves everything (positive means earlier)", () => {
  const { lines } = parseLrc("[offset:+500]\n[00:10.00]Hello");
  near(lines[0].start, 9.5);
});

test("word stamps give real word timing", () => {
  const { lines, wordTiming } = parseLrc("[00:10.00]<00:10.00>Hello <00:10.60>big <00:11.20>world\n[00:13.00]next");
  assert.equal(wordTiming, true);
  assert.equal(lines[0].estimated, false);
  assert.deepEqual(lines[0].words.map((w) => w.text), ["Hello", "big", "world"]);
  near(lines[0].words[1].start, 10.6);
  near(lines[0].words[1].end, 11.2);
  assert.equal(lines[0].text, "Hello big world");
});

test("section marks and note-only rows are dropped", () => {
  const { lines } = parseLrc("[00:01.00][Chorus]\n[00:02.00]♪\n[00:03.00](Instrumental)\n[00:04.00]Real words");
  assert.deepEqual(lines.map((l) => l.text), ["Real words"]);
});

test("non-Latin lyrics survive", () => {
  const { lines } = parseLrc("[00:01.00]君の名前を呼ぶ\n[00:05.00]Привет мир", { noSpace: false });
  assert.equal(lines.length, 2);
});

test("lines never overlap, even with duplicate timestamps", () => {
  const { lines } = parseLrc("[00:10.00]one\n[00:10.00]two\n[00:11.00]three");
  for (let i = 1; i < lines.length; i += 1) assert.ok(lines[i - 1].end <= lines[i].start + 1e-9);
});

test("garbage input gives no lines and no crash", () => {
  assert.deepEqual(parseLrc("").lines, []);
  assert.deepEqual(parseLrc(null).lines, []);
  assert.deepEqual(parseLrc("hello\nworld").lines, []);
});

test("a line that began before the clip but is still sung stays whole, a mere tail is dropped", () => {
  const { lines } = parseLrc("[00:05.00]one two three four\n[00:11.00]next");
  const kept = placeLines(lines, -8, 20); // line spans -3..2.92 on the clip
  assert.equal(kept.length, 2);
  assert.equal(kept[0].words.length, 4);
  assert.ok(kept[0].words.every((w) => w.start >= 0 && w.end >= w.start));
  assert.equal(placeLines(lines, -10.8, 20).length, 1); // only 0.12 s of it is left: dropped
});

test("placeLines drops what is off the clip and clamps a straddling line", () => {
  const { lines } = parseLrc("[00:05.00]before\n[00:08.00]straddles\n[00:12.00]inside\n[01:00.00]after");
  const placed = placeLines(lines, -9, 20);
  assert.deepEqual(placed.map((l) => l.text), ["straddles", "inside"]);
  assert.equal(placed[0].start, 0);
  assert.ok(placed[0].words.every((w) => w.start >= 0));
  near(placed[1].start, 3);
});

test("alignLineAt puts the chosen line at the playhead", () => {
  const { lines } = parseLrc("[00:30.00]a b\n[00:34.00]c d\n[00:38.00]e f");
  const aligned = alignLineAt(lines, 1, 2, 30);
  assert.deepEqual(aligned.map((l) => l.text), ["a b", "c d", "e f"]);
  near(aligned[1].start, 2);
  near(aligned[0].start, -2 < 0 ? 0 : -2);
  near(aligned[2].start, 6);
});
