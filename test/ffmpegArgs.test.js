import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { muteArgs, compressArgs, compatArgs, trimArgs, gifArgs, ringtoneArgs, mp3Args } from "../src/lib/ffmpegArgs.js";

test("compress quality maps to a sane CRF and audio bitrate", () => {
  const best = compressArgs("i", "o", { quality: 10, mute: false });
  const worst = compressArgs("i", "o", { quality: 1, mute: false });
  assert.equal(best[best.indexOf("-crf") + 1], "18");
  assert.equal(worst[worst.indexOf("-crf") + 1], "40");
  assert.equal(best[best.indexOf("-b:a") + 1], "152k");
  assert.ok(compressArgs("i", "o", { quality: 5, mute: true }).includes("-an"));
});

test("mute copies the video stream instead of re-encoding", () => {
  const args = muteArgs("i", "o");
  assert.deepEqual(args.slice(args.indexOf("-c:v"), args.indexOf("-c:v") + 2), ["-c:v", "copy"]);
  assert.ok(args.includes("-an"));
  assert.ok(!args.includes("-crf"));
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
test("every builder produces a real file with native ffmpeg", { skip: !hasFfmpeg && "ffmpeg not installed" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "ff-"));
  const input = join(dir, "in.mp4");
  const made = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=540x960:rate=24:duration=4", "-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", input]);
  assert.equal(made.status, 0, String(made.stderr));

  const run = (name, build, options) => {
    const output = join(dir, name);
    const result = spawnSync("ffmpeg", ["-v", "error", "-y", ...build(input, output, options)]);
    assert.equal(result.status, 0, name + ": " + String(result.stderr));
    assert.ok(existsSync(output) && statSync(output).size > 500, name + " is empty");
    return output;
  };
  const probe = (file, entries) => spawnSync("ffprobe", ["-v", "error", "-show_entries", entries, "-of", "csv=p=0", file], { encoding: "utf8" }).stdout.trim();

  const muted = run("mute.mp4", muteArgs);
  assert.equal(probe(muted, "stream=codec_type"), "video", "mute keeps only the video stream");
  run("compress.mp4", compressArgs, { quality: 3, mute: false });
  run("compat.mp4", compatArgs, { mute: false });
  run("trim-fast.mp4", trimArgs, { start: 1, duration: 2, precise: false });
  run("trim-precise.mp4", trimArgs, { start: 1, duration: 2, precise: true });
  const gif = run("clip.gif", gifArgs, { start: 0.5, duration: 2 });
  assert.equal(probe(gif, "stream=codec_name"), "gif");
  const ring = run("ring.mp3", ringtoneArgs, { start: 0, duration: 3 });
  assert.equal(probe(ring, "stream=codec_name"), "mp3");
  run("audio.mp3", mp3Args, { bitrate: 96 });
});
