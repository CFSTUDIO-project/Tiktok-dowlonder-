import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanWords, groupWords, spreadWords, rewriteLine, retimeLine, moveLineStart, shiftLines,
  linesFromText, activeIndex, wordFill, formatClock, parseClock, toSrt, toLrc, toTxt,
  planChunks, encodeWav, offsetWords, isJunkLine, usesNoSpaces
} from "../src/studio/lyrics.js";

const w = (text, start, end) => ({ text, start, end });

test("cleanWords orders words, clamps runaway durations and drops sound tags", () => {
  const out = cleanWords([
    w("Halo", 1, 1.4), w("[Music]", 1.5, 2), w("(upbeat", 2, 2.2), w("music)", 2.2, 3), w("dunia", 1.2, 9), w("", 3, 4)
  ]);
  assert.deepEqual(out.map((x) => x.text), ["Halo", "dunia"]);
  assert.ok(out[1].start >= out[0].end, "no overlap");
  assert.ok(out[1].end - out[1].start <= 1.8 + 1e-9, "long word is clamped");
});

test("cleanWords limits endless repeats", () => {
  const raw = Array.from({ length: 20 }, (_, i) => w("la", i, i + 0.5));
  assert.equal(cleanWords(raw).length, 8);
});

test("groupWords splits on pauses, word count and sentence ends", () => {
  const words = [w("satu", 0, 0.4), w("dua", 0.5, 0.9), w("tiga", 2, 2.4), w("empat", 2.5, 2.9)];
  const lines = groupWords(words);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, "satu dua");
  assert.equal(lines[1].start, 2);

  const long = Array.from({ length: 15 }, (_, i) => w("kata" + i, i * 0.3, i * 0.3 + 0.25));
  assert.ok(groupWords(long).every((line) => line.words.length <= 7));
});

test("groupWords joins CJK without spaces", () => {
  assert.equal(usesNoSpaces("ja"), true);
  const lines = groupWords([w("你", 0, 0.2), w("好", 0.2, 0.4)], { noSpace: true });
  assert.equal(lines[0].text, "你好");
});

test("junk lines are recognised", () => {
  assert.equal(isJunkLine("Thanks for watching!"), true);
  assert.equal(isJunkLine("Terima kasih telah menonton"), true);
  assert.equal(isJunkLine("Aku sayang kamu"), false);
  assert.equal(isJunkLine("   "), true);
  assert.equal(isJunkLine("你好"), false, "non-Latin lyrics are kept");
  assert.equal(isJunkLine("Привет, мир"), false);
  assert.equal(isJunkLine("♪ ♪"), true);
});

test("rewriteLine keeps the timing of the line", () => {
  const [line] = groupWords([w("a", 5, 5.5), w("b", 5.5, 6)]);
  const next = rewriteLine(line, "halo dunia indah");
  assert.equal(next.start, 5);
  assert.equal(next.end, 6);
  assert.equal(next.words.length, 3);
  assert.equal(next.words.at(-1).end, 6);
  assert.ok(next.words.every((word, i, all) => !i || word.start >= all[i - 1].end - 1e-9));
});

test("retimeLine and moveLineStart scale words", () => {
  const line = { start: 10, end: 12, text: "a b", words: [w("a", 10, 11), w("b", 11, 12)] };
  const moved = moveLineStart(line, 20);
  assert.equal(moved.start, 20);
  assert.equal(moved.end, 22);
  assert.equal(moved.words[1].start, 21);
  const stretched = retimeLine(line, 10, 14);
  assert.equal(stretched.words[1].end, 14);
});

test("shiftLines never goes below zero", () => {
  const lines = [{ start: 0.1, end: 1, text: "x", words: [w("x", 0.1, 1)] }];
  assert.equal(shiftLines(lines, -1)[0].start, 0);
  assert.equal(shiftLines(lines, 0.5)[0].start, 0.6);
  assert.deepEqual(shiftLines([], 1), []);
});

test("linesFromText spreads rows over the duration", () => {
  const lines = linesFromText("baris satu\n\nbaris dua yang lebih panjang", 20);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].start, 0);
  assert.ok(lines[1].start > lines[0].start);
  assert.ok(lines[1].end <= 20.0001);
  assert.deepEqual(linesFromText("   ", 10), []);
});

test("activeIndex and wordFill", () => {
  const lines = [{ start: 1, end: 2 }, { start: 3, end: 4 }];
  assert.equal(activeIndex(lines, 0), -1);
  assert.equal(activeIndex(lines, 1.5), 0);
  assert.equal(activeIndex(lines, 5), 1);
  assert.equal(wordFill(w("a", 1, 2), 0), 0);
  assert.equal(wordFill(w("a", 1, 2), 1.5), 0.5);
  assert.equal(wordFill(w("a", 1, 2), 3), 1);
});

test("clock formatting and parsing", () => {
  assert.equal(formatClock(83.46), "1:23.5");
  assert.equal(formatClock(5), "0:05.0");
  assert.equal(parseClock("1:23.4"), 83.4);
  assert.equal(parseClock("83"), 83);
  assert.equal(parseClock("1,5"), 1.5);
  assert.equal(parseClock("abc"), null);
  assert.equal(parseClock(""), null);
});

test("SRT, LRC and TXT output", () => {
  const lines = [
    { start: 1.5, end: 3, text: "Halo", words: [] },
    { start: 3.1, end: 5, text: "Dunia", words: [] }
  ];
  const srt = toSrt(lines);
  assert.match(srt, /^1\n00:00:01,500 --> 00:00:03,080\nHalo\n/);
  assert.match(srt, /\n2\n00:00:03,100 --> 00:00:05,400\nDunia\n$/);
  assert.equal(toLrc(lines, { title: "Tes" }), "[ti:Tes]\n[00:01.50]Halo\n[00:03.10]Dunia\n");
  assert.equal(toTxt(lines), "Halo\nDunia\n");
});

test("planChunks cuts at the quietest moment and never exceeds the limit", () => {
  const sr = 100;
  const samples = new Float32Array(sr * 100).fill(0.5);
  // a quiet gap at 25.0 - 25.3 s
  for (let i = 2500; i < 2530; i += 1) samples[i] = 0;
  const pieces = planChunks(samples, sr, { maxSeconds: 29, searchSeconds: 6, minSeconds: 8 });
  assert.equal(pieces[0][0], 0);
  assert.ok(pieces[0][1] >= 2500 && pieces[0][1] <= 2530, "first cut lands in the gap, got " + pieces[0][1]);
  for (const [from, to] of pieces) assert.ok(to - from <= 29 * sr);
  assert.equal(pieces.at(-1)[1], samples.length);
  for (let i = 1; i < pieces.length; i += 1) assert.equal(pieces[i][0], pieces[i - 1][1]);
});

test("planChunks handles short audio", () => {
  assert.deepEqual(planChunks(new Float32Array(1000), 16000), [[0, 1000]]);
  assert.deepEqual(planChunks(new Float32Array(0), 16000), []);
});

test("encodeWav writes a valid 16-bit mono header", () => {
  const wav = encodeWav(new Float32Array([0, 1, -1, 2]), 16000);
  const view = new DataView(wav);
  const tag = (o) => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(o + i)));
  assert.equal(tag(0), "RIFF");
  assert.equal(tag(8), "WAVE");
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(40, true), 8);
  assert.equal(view.getInt16(46, true), 32767);
  assert.equal(view.getInt16(48, true), -32768);
  assert.equal(view.getInt16(50, true), 32767, "values above 1 are clipped");
  assert.equal(wav.byteLength, 44 + 8);
});

test("offsetWords shifts timestamps", () => {
  assert.deepEqual(offsetWords([w("a", 1, 2)], 10), [w("a", 11, 12)]);
  assert.deepEqual(offsetWords(null, 10), []);
});

test("spreadWords weights by length", () => {
  const out = spreadWords("a bbb", 0, 4);
  assert.equal(out[0].end, 1);
  assert.equal(out[1].end, 4);
  assert.deepEqual(spreadWords("", 0, 1), []);
});
