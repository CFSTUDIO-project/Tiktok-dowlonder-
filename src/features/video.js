/* The video tab: preview, Standar or HD, what HD really is, and the download with its options. */
import { $, $$, formatBytes, proxyUrl, randomFilename, clickDownload, saveBlob, fetchBlobWithProgress } from "../lib/util.js";
import { toast, progress } from "../lib/ui.js";
import { log } from "../lib/log.js";
import { inspectVideo, inspectBlob } from "../lib/mp4.js";
import { describeInfo, judgeQuality } from "../lib/quality.js";
import { runFFmpeg } from "../lib/ffmpeg.js";
import { muteArgs, compressArgs, compatArgs } from "../lib/ffmpegArgs.js";

const canPlayHevc = document.createElement("video").canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') !== "";

let clip = null;
let token = 0;
let previewToken = 0;
let busy = false;
let ensure = () => true;

const media = (kind) => clip?.media?.[kind] || null;
const chosenKind = () => ($$('input[name="quality"]').find((input) => input.checked)?.value === "hd" ? "hd" : "standard");

/** The file behind the chosen quality. */
export function chosenVideoUrl() {
  return media(chosenKind()) || media("standard") || media("hd");
}

/** The name the person typed (without extension), or a fresh Tiktok_downloader_12345. */
export function fileBase() {
  const typed = $("#fileName").value.trim()
    .replace(/\.(mp4|mp3|m4a|jpe?g|gif|zip)$/i, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .slice(0, 80);
  return typed || randomFilename("x").replace(/\.x$/, "");
}

/* ---------- preview ---------- */

function showEmpty(text) {
  $("#previewEmpty").hidden = false;
  $("#previewEmptyText").textContent = text;
}

function setPreview(kind = chosenKind()) {
  const video = $("#videoPreview");
  const id = ++previewToken;
  const remote = media(kind) || media("standard") || media("hd");
  video.pause();
  video.onerror = null;
  video.onloadeddata = null;
  video.removeAttribute("src");
  video.load();
  $("#previewEmpty").hidden = true;
  video.poster = clip?.cover ? proxyUrl(clip.cover, "cover", true) : "";
  if (!remote) return showEmpty("Video ini tidak punya file yang bisa diputar.");

  const failed = () => {
    if (id !== previewToken) return;
    const standard = media("standard");
    if (kind === "hd" && standard && standard !== remote) {
      // The choice stays HD; only the preview steps down, and we say so.
      toast("Pratinjau memakai versi Standar karena HP ini tidak bisa memutar HD. Unduhanmu tetap HD.");
      setPreview("standard");
      return;
    }
    showEmpty("Pratinjau tidak bisa diputar di HP ini. Unduhannya tetap bisa dipakai.");
    log("Pratinjau video gagal diputar", "warning");
  };
  video.onerror = failed;
  video.onloadeddata = () => {
    if (id === previewToken && !video.videoWidth) failed(); // sound but no picture: unsupported codec
  };
  video.src = proxyUrl(remote, "pratinjau", true);
}

/* ---------- what is HD really? ---------- */

/** Reads only the header bytes of a remote file through our proxy. */
function rangeReader(remote) {
  return async (start, end) => {
    const response = await fetch(proxyUrl(remote, "periksa", true), { headers: { Range: "bytes=" + start + "-" + end } });
    if (response.status === 206) {
      const total = Number(/\/(\d+)$/.exec(response.headers.get("content-range") || "")?.[1]) || null;
      return { bytes: await response.arrayBuffer(), total };
    }
    if (!response.ok || !response.body) throw new Error("HTTP " + response.status);
    // The server ignored the range: read as far as we need, then stop.
    const total = Number(response.headers.get("content-length")) || null;
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    while (received <= end) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
    }
    reader.cancel().catch(() => {});
    const whole = await new Blob(chunks).arrayBuffer();
    return { bytes: whole.slice(start, end + 1), total };
  };
}

/** info object, null when the file has no picture, undefined when it could not be read. */
async function inspectRemote(remote) {
  try {
    return await inspectVideo(rangeReader(remote));
  } catch {
    return undefined;
  }
}

function setVerdict(tone, text) {
  const node = $("#hdVerdict");
  node.hidden = !text;
  node.dataset.tone = tone;
  node.textContent = text;
}

function disableHd(reason) {
  const input = $('input[name="quality"][value="hd"]');
  const wasChosen = input.checked;
  input.disabled = true;
  input.checked = false;
  if (wasChosen) $('input[name="quality"][value="standard"]').checked = true;
  $("#metaHd").textContent = reason;
  return wasChosen;
}

async function checkQuality(mine) {
  const standardUrl = media("standard");
  const hdUrl = media("hd");
  if (!hdUrl) {
    disableHd("Tidak tersedia");
    setVerdict("unknown", judgeQuality(null, null, { hasHd: false }).text);
    const standard = standardUrl ? await inspectRemote(standardUrl) : null;
    if (mine === token && standard) $("#metaStandard").textContent = describeInfo(standard, clip.duration);
    return;
  }
  setVerdict("unknown", "Memeriksa isi file asli Standar dan HD…");
  const [standard, hd] = await Promise.all([
    standardUrl ? inspectRemote(standardUrl) : undefined,
    inspectRemote(hdUrl)
  ]);
  if (mine !== token) return;
  if (standard) $("#metaStandard").textContent = describeInfo(standard, clip.duration);
  if (hd === null) {
    if (disableHd("Bukan video")) setPreview("standard");
    setVerdict("warn", "Penyedia memberi file tanpa gambar sebagai HD, jadi pilihan HD dimatikan.");
    return;
  }
  if (hd) $("#metaHd").textContent = describeInfo(hd, clip.duration);
  const verdict = judgeQuality(standard || null, hd || null, { hasHd: true, canPlayHevc });
  setVerdict(verdict.tone, verdict.text);
  log("Pemeriksaan HD: " + verdict.text);
}

/* ---------- download ---------- */

function options() {
  return {
    mute: $("#optMute").checked,
    compat: $("#optCompat").checked,
    compress: $("#optCompress").checked,
    quality: Number($("#compressQuality").value)
  };
}

async function download() {
  if (busy || !clip || !ensure()) return;
  const remote = chosenVideoUrl();
  if (!remote) return toast("Tidak ada file video untuk diunduh.", "error");
  const name = fileBase() + ".mp4";
  const { mute, compat, compress, quality } = options();

  if (!mute && !compat && !compress) {
    clickDownload(proxyUrl(remote, name), name);
    toast("Unduhan dimulai.", "ok");
    log("Unduh video (" + chosenKind() + ")", "success");
    return;
  }

  busy = true;
  const button = $("#downloadVideo");
  button.disabled = true;
  try {
    progress.show("Mengunduh video…", 0);
    const source = await fetchBlobWithProgress(proxyUrl(remote, name, true), (percent, received, total) => {
      progress.show("Mengunduh video…", percent, formatBytes(received) + (total ? " dari " + formatBytes(total) : ""));
    });
    const info = await inspectBlob(source).catch(() => null);
    if (!info && !source.type.startsWith("video/")) throw new Error("File dari penyedia bukan video. Coba kualitas Standar.");

    const process = (args) => runFFmpeg(source, args, {
      ext: "mp4",
      type: "video/mp4",
      onProgress: (percent, detail) => progress.show("Mengolah video…", percent, detail)
    });

    let result = source;
    if (compress) {
      result = await process((input, output) => compressArgs(input, output, { quality, mute }));
      if (result.size >= source.size) {
        toast("Kompresi tidak membuat file lebih kecil, jadi yang disimpan versi aslinya.");
        result = mute ? await process(muteArgs) : source;
      }
    } else if (compat && info?.codec !== "H.264") {
      result = await process((input, output) => compatArgs(input, output, { mute }));
    } else if (mute) {
      result = await process(muteArgs);
    } else if (compat) {
      toast("Video ini sudah H.264, jadi tidak perlu diubah.");
    }

    saveBlob(result, name);
    progress.done("Video siap", formatBytes(result.size));
    log("Video disimpan, " + formatBytes(result.size), "success");
  } catch (error) {
    progress.hide();
    toast(error.message, "error");
  } finally {
    busy = false;
    button.disabled = false;
  }
}

/* ---------- wiring ---------- */

export function initVideo({ ensure: ensureConsent }) {
  ensure = ensureConsent;
  $$('input[name="quality"]').forEach((input) => input.addEventListener("change", () => {
    if (input.checked) setPreview(input.value);
  }));
  $("#optCompress").addEventListener("change", (event) => { $("#compressBox").hidden = !event.target.checked; });
  $("#compressQuality").addEventListener("input", (event) => { $("#compressValue").textContent = event.target.value + " dari 10"; });
  $("#downloadVideo").addEventListener("click", download);
}

/** Fill the tab for a freshly analysed clip. */
export function showVideo(data) {
  clip = data;
  const mine = ++token;
  const hdInput = $('input[name="quality"][value="hd"]');
  hdInput.disabled = false;
  $('input[name="quality"][value="standard"]').checked = true;
  $("#metaStandard").textContent = data.size ? formatBytes(data.size) : "Kualitas biasa";
  $("#metaHd").textContent = data.hdSize ? formatBytes(data.hdSize) : "Memeriksa…";
  $("#fileName").value = randomFilename("mp4").replace(/\.mp4$/, "");
  setVerdict("unknown", "");
  setPreview("standard");
  checkQuality(mine);
}

/** Stop playing and forget the clip (used for photo posts). */
export function clearVideo() {
  clip = null;
  token += 1;
  previewToken += 1;
  const video = $("#videoPreview");
  video.pause();
  video.removeAttribute("src");
  video.load();
  setVerdict("unknown", "");
}
