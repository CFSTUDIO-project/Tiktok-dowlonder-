import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectVideo, inspectBlob } from "../src/lib/mp4.js";

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
function box(type, ...parts) {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(8 + body.length), Buffer.from(type, "latin1"), body]);
}
function track(kind, fourcc, width, height) {
  const hdlr = box("hdlr", Buffer.alloc(8), Buffer.from(kind, "latin1"), Buffer.alloc(12));
  const entry = Buffer.alloc(86);
  entry.writeUInt32BE(86, 0);
  entry.write(fourcc, 4, "latin1");
  entry.writeUInt16BE(1, 14);
  entry.writeUInt16BE(width, 32);
  entry.writeUInt16BE(height, 34);
  const stsd = box("stsd", Buffer.alloc(4), u32(1), entry);
  return box("trak", box("mdia", hdlr, box("minf", box("stbl", stsd))));
}
const moov = (fourcc, w, h) => box("moov", track("soun", "mp4a", 0, 0), track("vide", fourcc, w, h));
const ftyp = box("ftyp", Buffer.from("isom"), u32(512), Buffer.from("isomiso2"));

function rangeOf(buffer) {
  return async (start, end) => {
    const slice = buffer.subarray(start, Math.min(buffer.length, end + 1));
    return { bytes: slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.length), total: buffer.length };
  };
}

test("reads codec and size when moov sits at the start", async () => {
  const file = Buffer.concat([ftyp, moov("avc1", 576, 1024), box("mdat", Buffer.alloc(2000))]);
  assert.deepEqual(await inspectVideo(rangeOf(file)), { codec: "H.264", width: 576, height: 1024, bytes: file.length });
});

test("finds moov at the end of a large file with a second ranged read", async () => {
  const file = Buffer.concat([ftyp, box("mdat", Buffer.alloc(900_000)), moov("hvc1", 1080, 1920)]);
  let calls = 0;
  const fetchRange = rangeOf(file);
  const info = await inspectVideo((s, e) => { calls += 1; return fetchRange(s, e); });
  assert.equal(info.codec, "H.265");
  assert.equal(info.height, 1920);
  assert.ok(calls >= 2 && calls <= 4, "calls: " + calls);
});

test("returns null for files without a video track or garbage", async () => {
  const audioOnly = Buffer.concat([ftyp, box("moov", track("soun", "mp4a", 0, 0))]);
  assert.equal(await inspectVideo(rangeOf(audioOnly)), null);
  assert.equal(await inspectVideo(rangeOf(Buffer.from("this is not an mp4 file at all, just text"))), null);
  assert.equal(await inspectBlob(new Blob([Buffer.alloc(4)])), null);
});

test("maps AV1 and unknown codecs", async () => {
  const av1 = Buffer.concat([ftyp, moov("av01", 640, 360)]);
  assert.equal((await inspectVideo(rangeOf(av1))).codec, "AV1");
  const odd = Buffer.concat([ftyp, moov("zzzz", 640, 360)]);
  assert.equal((await inspectVideo(rangeOf(odd))).codec, "zzzz");
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
test("agrees with real ffmpeg output (H.264 faststart, H.264 moov-at-end, H.265)", { skip: !hasFfmpeg && "ffmpeg not installed" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "mp4-"));
  const make = (name, codecArgs, extra = []) => {
    const out = join(dir, name);
    const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=360x640:rate=15:duration=2", "-f", "lavfi", "-i", "sine=duration=2", ...codecArgs, ...extra, out]);
    assert.equal(r.status, 0, String(r.stderr));
    return readFileSync(out);
  };
  const fast = make("a.mp4", ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"], ["-movflags", "+faststart"]);
  const slow = make("b.mp4", ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"]);
  const hevc = make("c.mp4", ["-c:v", "libx265", "-tag:v", "hvc1", "-pix_fmt", "yuv420p", "-c:a", "aac"], ["-movflags", "+faststart"]);
  for (const [file, codec] of [[fast, "H.264"], [slow, "H.264"], [hevc, "H.265"]]) {
    const info = await inspectVideo(rangeOf(file));
    assert.equal(info.codec, codec);
    assert.equal(info.width, 360);
    assert.equal(info.height, 640);
  }
});
