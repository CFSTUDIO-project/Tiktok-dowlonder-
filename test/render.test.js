import test from "node:test";
import assert from "node:assert/strict";
import { THEMES, RATIOS, drawLyricFrame, floatIndex, layoutRows, lineVisibility, mix, rgba, easeOutBack, smooth } from "../src/studio/render.js";
import { parseLrc } from "../src/studio/lrc.js";

/** A canvas context that records calls and reports numbers that are not finite. */
function fakeContext() {
  const state = { font: "", filter: "none", bad: [], calls: 0 };
  const numeric = new Set(["fillText", "strokeText", "translate", "scale", "arc", "fillRect", "drawImage", "moveTo", "lineTo", "rotate", "createLinearGradient", "createRadialGradient", "addColorStop"]);
  const target = {
    measureText: (text) => ({ width: String(text).length * (Number((state.font.match(/(\d+)px/) || [0, 16])[1]) || 16) * 0.55 }),
    createLinearGradient: (...args) => { check("createLinearGradient", args); return { addColorStop: (...stop) => check("addColorStop", [stop[0]]) }; },
    createRadialGradient: (...args) => { check("createRadialGradient", args); return { addColorStop() {} }; },
    createConicGradient: () => ({ addColorStop() {} })
  };
  function check(name, args) {
    state.calls += 1;
    if (numeric.has(name) && args.some((value) => typeof value === "number" && !Number.isFinite(value))) state.bad.push([name, args]);
  }
  const ctx = new Proxy(target, {
    get(t, key) {
      if (key in t) return t[key];
      if (key === "__state") return state;
      if (key in state) return state[key];
      return (...args) => check(String(key), args);
    },
    set(t, key, value) { state[key] = value; return true; }
  });
  return ctx;
}

const SONG = parseLrc([
  "[00:02.00]First line of the song", "[00:06.00]Second line goes a little longer than the first one did",
  "[00:10.00]Short", "[00:10.50]Back to back lines", "[00:11.00]Close together", "[00:20.00]", "[00:25.00]After a long break we return"
].join("\n"), { duration: 30 }).lines;
const CJK = parseLrc("[00:01.00]君の名前を呼ぶたび\n[00:05.00]胸が熱くなる", { noSpace: true }).lines;

test("easing and timing helpers behave", () => {
  assert.equal(smooth(0, 1, -1), 0);
  assert.equal(smooth(0, 1, 2), 1);
  assert.ok(easeOutBack(0.5) > 0.9 && Math.abs(easeOutBack(1) - 1) < 1e-9);
  assert.equal(mix("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(rgba("#ff0000", 0.5), "rgba(255,0,0,0.500)");
  assert.equal(rgba("#f00", 2), "rgba(255,0,0,1.000)");
});

test("floatIndex rests on a line, then eases to the next just before it starts", () => {
  assert.equal(floatIndex(SONG, -5), 0);
  assert.equal(floatIndex(SONG, 3), 0);
  const before = floatIndex(SONG, 6 - 0.2);
  assert.ok(before > 0 && before < 1, "mid-transition " + before);
  assert.equal(floatIndex(SONG, 7), 1);
  let last = -1;
  for (let t = 0; t < 40; t += 0.05) {
    const value = floatIndex(SONG, t);
    assert.ok(value >= last - 0.2, "does not run backwards at " + t); // overlapping transitions may step back a little
    last = value;
  }
  assert.equal(floatIndex([], 3), 0);
});

test("lineVisibility enters before the line starts and leaves after it ends, or when replaced", () => {
  const line = SONG[0];
  assert.equal(lineVisibility(SONG, 0, line.start - 1).visible, false);
  assert.equal(lineVisibility(SONG, 0, line.start).visible, true);
  assert.equal(lineVisibility(SONG, 0, line.start).exit, 0);
  assert.equal(lineVisibility(SONG, 0, line.end + 5).visible, false);
  // line 1 replaces line 0 as soon as it is about to start
  assert.ok(lineVisibility(SONG, 0, SONG[1].start - 0.05).exit > 0);
});

test("layoutRows wraps at maxWidth and never splits a word", () => {
  const words = "one two three four five six".split(" ").map((text) => ({ text }));
  const rows = layoutRows(words, 100, (text) => text.length * 10);
  assert.ok(rows.length > 1);
  for (const row of rows) assert.ok(row.width <= 100 || row.items.length === 1);
  assert.equal(rows.flatMap((row) => row.items).length, 6);
  assert.equal(layoutRows([], 100, () => 10).length, 0);
});

for (const theme of Object.keys(THEMES)) {
  test("look '" + theme + "' draws every ratio and time with finite numbers", () => {
    const times = [-3, 0, 0.5, 1.9, 2, 3.3, 5.8, 6.1, 9.9, 10.4, 10.9, 11.4, 13, 21, 24.8, 26, 40, 9999];
    for (const [name, [W, H]] of Object.entries(RATIOS)) {
      for (const [label, lines, noSpace] of [["song", SONG, false], ["cjk", CJK, true], ["one", SONG.slice(0, 1), false], ["none", [], false]]) {
        for (const time of times) {
          const ctx = fakeContext();
          assert.doesNotThrow(() => drawLyricFrame(ctx, W, H, { lines, time, duration: 30, theme, noSpace, title: "Judul Panjang Sekali Untuk Diuji", artist: "Artis" }), theme + " " + name + " " + label + " t=" + time);
          assert.deepEqual(ctx.__state.bad, [], theme + " " + name + " " + label + " t=" + time);
          assert.ok(ctx.__state.calls > 0);
        }
      }
    }
  });
}

test("unknown theme falls back instead of crashing, odd words are tolerated", () => {
  const ctx = fakeContext();
  assert.doesNotThrow(() => drawLyricFrame(ctx, 540, 960, { lines: SONG, time: 3, theme: "nope" }));
  const odd = [{ start: 1, end: 2, text: "", words: [] }, { start: 3, end: 3, text: "x", words: [{ text: "x", start: 3, end: 3 }] }];
  for (const theme of Object.keys(THEMES)) {
    for (const time of [0, 1.5, 3, 4]) assert.doesNotThrow(() => drawLyricFrame(fakeContext(), 540, 960, { lines: odd, time, theme }), theme);
  }
});
