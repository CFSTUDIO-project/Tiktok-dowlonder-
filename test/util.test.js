import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractTikTokUrls, formatBytes, formatDuration, isTikTokHost, buildZip, proxyUrl, timeAgo, safeSlug } from "../src/lib/util.js";
import { redact } from "../src/lib/log.js";

test("extractTikTokUrls reads TikTok's share message and bare links", () => {
  const share = "Lihat video keren ini https://vt.tiktok.com/ZSabc123/ di TikTok! Juga www.tiktok.com/@dia/video/7300000000000000000?is_from_webapp=1.";
  assert.deepEqual(extractTikTokUrls(share), [
    "https://vt.tiktok.com/ZSabc123/",
    "https://www.tiktok.com/@dia/video/7300000000000000000?is_from_webapp=1"
  ]);
  assert.deepEqual(extractTikTokUrls("tiktok.com/@a/video/1"), ["https://tiktok.com/@a/video/1"]);
});

test("extractTikTokUrls refuses look-alike hosts and removes duplicates", () => {
  assert.deepEqual(extractTikTokUrls("https://nottiktok.com/@a/video/1 https://tiktok.com.evil.io/x"), []);
  assert.deepEqual(extractTikTokUrls("http://vm.tiktok.com/abc/ http://vm.tiktok.com/abc/"), ["https://vm.tiktok.com/abc/"]);
  assert.deepEqual(extractTikTokUrls(""), []);
  assert.deepEqual(extractTikTokUrls(null), []);
});

test("isTikTokHost", () => {
  assert.equal(isTikTokHost("www.tiktok.com"), true);
  assert.equal(isTikTokHost("tiktok.com"), true);
  assert.equal(isTikTokHost("eviltiktok.com"), false);
});

test("formatters use Indonesian decimals", () => {
  assert.equal(formatBytes(1536), "1,5 KB");
  assert.equal(formatBytes(0), "—");
  assert.equal(formatDuration(75), "1:15");
  assert.equal(formatDuration(-1), "—");
});

test("proxyUrl encodes the remote URL", () => {
  const url = proxyUrl("https://a.tiktokcdn.com/x?y=1&z=2", "v.mp4", true);
  const params = new URL("https://x" + url).searchParams;
  assert.equal(params.get("url"), "https://a.tiktokcdn.com/x?y=1&z=2");
  assert.equal(params.get("inline"), "1");
});

test("redact hides links and secrets", () => {
  assert.equal(redact("buka https://x.com/a?b=1 sekarang"), "buka [tautan disembunyikan] sekarang");
  assert.match(redact("x-tikwmapi-key: abc123"), /disembunyikan/);
  assert.doesNotMatch(redact("api_key=SECRET123"), /SECRET123/);
});

test("buildZip makes a ZIP that real unzip tools accept", async (t) => {
  const files = [
    { name: "a.txt", data: new TextEncoder().encode("halo dunia") },
    { name: "folder/b.bin", data: Uint8Array.from({ length: 5000 }, (_, i) => i % 251) },
    { name: "kosong.txt", data: new Uint8Array(0) }
  ];
  const blob = buildZip(files);
  const dir = mkdtempSync(join(tmpdir(), "zip-"));
  const file = join(dir, "t.zip");
  writeFileSync(file, Buffer.from(await blob.arrayBuffer()));
  const python = spawnSync("python3", ["-I", "-c", "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(','.join(sorted(z.namelist())));print(z.read('a.txt').decode())", file], { encoding: "utf8" });
  if (python.error) return t.skip("python3 not available");
  assert.equal(python.status, 0, python.stderr);
  assert.match(python.stdout, /a\.txt,folder\/b\.bin,kosong\.txt/);
  assert.match(python.stdout, /halo dunia/);
});

test("timeAgo speaks Indonesian and moves up through the units", () => {
  const now = Date.UTC(2026, 11, 22, 12, 0, 0);
  assert.equal(timeAgo(now - 20_000, now), "baru saja");
  assert.equal(timeAgo(now - 59_000, now), "baru saja");
  assert.equal(timeAgo(now - 90_000, now), "1 menit lalu");
  assert.equal(timeAgo(now - 5 * 60_000, now), "5 menit lalu");
  assert.equal(timeAgo(now - 3 * 3_600_000, now), "3 jam lalu");
  assert.equal(timeAgo(now - 2 * 86_400_000, now), "2 hari lalu");
  assert.match(timeAgo(now - 90 * 86_400_000, now), /2026|Sep|Okt/);
  assert.equal(timeAgo(now + 5000, now), "baru saja", "a clock that runs ahead never shows a negative time");
});

test("safeSlug keeps only filename-safe characters", () => {
  assert.equal(safeSlug("Café Del Mar!"), "Cafe_Del_Mar");
  assert.equal(safeSlug("  @user.name_01 "), "user_name_01");
  assert.equal(safeSlug("日本語"), "video");
  assert.equal(safeSlug("", 10, "x"), "x");
  assert.equal(safeSlug("a".repeat(60), 12).length, 12);
  assert.equal(safeSlug("abc def ghi jkl", 8), "abc_def");
});
