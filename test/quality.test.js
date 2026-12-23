import test from "node:test";
import assert from "node:assert/strict";
import { describeInfo, judgeQuality } from "../src/lib/quality.js";

const std = { width: 576, height: 1024, codec: "H.264", bytes: 1_000_000 };

test("describeInfo is compact and uses the short side for the p label", () => {
  assert.equal(describeInfo({ width: 1080, height: 1920, codec: "H.265", bytes: 4_000_000 }, 10), "1080p · 1080×1920 · H.265 · 3,8 MB · 3,2 Mbps");
  assert.equal(describeInfo(null), "—");
  assert.equal(describeInfo({ width: 0, height: 0, codec: "", bytes: 0 }), "—");
});

test("a taller HD is called real HD", () => {
  const verdict = judgeQuality(std, { width: 1080, height: 1920, codec: "H.264", bytes: 4_000_000 });
  assert.equal(verdict.tone, "good");
  assert.match(verdict.text, /HD asli: 1080×1920/);
});

test("same size but bigger file is only a better bitrate", () => {
  const verdict = judgeQuality(std, { width: 576, height: 1024, codec: "H.264", bytes: 2_000_000 });
  assert.equal(verdict.tone, "same");
  assert.match(verdict.text, /bitrate/);
  assert.match(verdict.text, /2,0×/);
});

test("identical HD is called what it is", () => {
  const verdict = judgeQuality(std, { ...std, bytes: 1_050_000 });
  assert.equal(verdict.tone, "same");
  assert.match(verdict.text, /sama saja/);
});

test("H.265 on a device that cannot play it becomes a warning with a fix", () => {
  const hd = { width: 1080, height: 1920, codec: "H.265", bytes: 4_000_000 };
  assert.equal(judgeQuality(std, hd, { canPlayHevc: false }).tone, "warn");
  assert.match(judgeQuality(std, hd, { canPlayHevc: false }).text, /Ubah ke H\.264/);
  assert.equal(judgeQuality(std, hd, { canPlayHevc: true }).tone, "good");
});

test("missing information never claims too much", () => {
  assert.equal(judgeQuality(std, null, { hasHd: false }).tone, "unknown");
  assert.match(judgeQuality(std, null, { hasHd: true }).text, /belum bisa diperiksa/);
  assert.match(judgeQuality(null, std).text, /^HD: 576p/);
});
