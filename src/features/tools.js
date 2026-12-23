/* The Audio, Alat and Info tabs of an analysed clip. Every video tool runs on the phone. */
import { $, el, formatBytes, formatCount, formatDuration, proxyUrl, clickDownload, saveBlob, fetchBlobWithProgress } from "../lib/util.js";
import { toast, progress } from "../lib/ui.js";
import { log } from "../lib/log.js";
import { runFFmpeg } from "../lib/ffmpeg.js";
import { trimArgs, gifArgs, ringtoneArgs, mp3Args } from "../lib/ffmpegArgs.js";
import { chosenVideoUrl, fileBase } from "./video.js";

const GIF_SECONDS = 10;
const RINGTONE_SECONDS = 30;

let clip = null;
let ensure = () => true;
let busy = false;
let cache = null; // { url, blob } of the last file fetched for editing

/** Fetches a media file once and keeps it, so trim, GIF and ringtone do not download it again. */
async function sourceBlob(remote, label) {
  if (cache?.url === remote) return cache.blob;
  const blob = await fetchBlobWithProgress(proxyUrl(remote, "sumber", true), (percent, received, total) => {
    progress.show(label, percent, formatBytes(received) + (total ? " dari " + formatBytes(total) : ""));
  });
  cache = { url: remote, blob };
  return blob;
}

/** Runs one job: consent, a single job at a time, progress, and a readable error. */
async function job(button, task) {
  if (busy || !clip) return;
  if (!ensure()) return;
  busy = true;
  button.disabled = true;
  try {
    await task();
  } catch (error) {
    progress.hide();
    toast(error.message, "error");
  } finally {
    busy = false;
    button.disabled = false;
  }
}

function finish(blob, name, title) {
  saveBlob(blob, name);
  progress.done(title, formatBytes(blob.size));
  log(title + ", " + formatBytes(blob.size), "success");
}

const process = (blob, args, ext, type, title) => runFFmpeg(blob, args, {
  ext,
  type,
  onProgress: (percent, detail) => progress.show(title, percent, detail)
});

/* ---------- audio ---------- */

async function typeOf(remote) {
  try {
    const response = await fetch(proxyUrl(remote, "cek", true), { method: "HEAD" });
    return (response.headers.get("content-type") || "").toLowerCase();
  } catch {
    return "";
  }
}

const audioExtension = (type) => (type.includes("mpeg") || type.includes("mp3") ? "mp3" : "m4a");

function downloadAudio(event) {
  job(event.currentTarget, async () => {
    const music = clip.media?.music;
    if (music) {
      const name = fileBase() + "." + audioExtension(await typeOf(music));
      clickDownload(proxyUrl(music, name), name);
      toast("Unduhan audio dimulai.", "ok");
      return;
    }
    const blob = await sourceBlob(chosenVideoUrl(), "Mengambil video…");
    const audio = await process(blob, (input, output) => mp3Args(input, output, { bitrate: 128 }), "mp3", "audio/mpeg", "Mengambil audionya…");
    finish(audio, fileBase() + ".mp3", "Audio siap");
  });
}

function convertMp3(event) {
  job(event.currentTarget, async () => {
    const remote = clip.media?.music || chosenVideoUrl();
    const bitrate = Number($("#mp3Bitrate").value) || 128;
    const blob = await sourceBlob(remote, "Mengunduh audio…");
    const audio = await process(blob, (input, output) => mp3Args(input, output, { bitrate }), "mp3", "audio/mpeg", "Mengubah ke MP3…");
    finish(audio, fileBase() + ".mp3", "MP3 siap");
  });
}

/* ---------- trim, GIF, ringtone, frame, cover ---------- */

const previewLength = () => {
  const video = $("#videoPreview");
  if (Number.isFinite(video.duration) && video.duration > 0) return video.duration;
  return clip?.duration || 0;
};

function selection() {
  const start = Number($("#trimStart").value);
  const end = Number($("#trimEnd").value);
  return { start, duration: Math.max(0.1, end - start) };
}

function showSelection() {
  const { start, duration } = selection();
  $("#trimLabel").textContent = formatDuration(start) + " – " + formatDuration(start + duration) + " (" + Math.round(duration) + " dtk)";
}

export function setTrimRange(seconds) {
  const length = Math.max(1, Math.round(seconds * 10) / 10);
  const start = $("#trimStart");
  const end = $("#trimEnd");
  start.max = end.max = String(length);
  start.value = "0";
  end.value = String(length);
  showSelection();
}

function moved(event) {
  const start = $("#trimStart");
  const end = $("#trimEnd");
  const max = Number(end.max);
  if (event.target === start && Number(start.value) > Number(end.value) - 0.5) end.value = String(Math.min(max, Number(start.value) + 0.5));
  if (event.target === end && Number(end.value) < Number(start.value) + 0.5) start.value = String(Math.max(0, Number(end.value) - 0.5));
  showSelection();
  const video = $("#videoPreview");
  if (video.readyState > 0) video.currentTime = Number(event.target.value);
}

function runTrim(event) {
  job(event.currentTarget, async () => {
    const blob = await sourceBlob(chosenVideoUrl(), "Mengunduh video…");
    const range = { ...selection(), precise: $("#trimPrecise").checked };
    const out = await process(blob, (input, output) => trimArgs(input, output, range), "mp4", "video/mp4", "Memotong video…");
    finish(out, fileBase() + "_potong.mp4", "Potongan siap");
  });
}

function runGif(event) {
  job(event.currentTarget, async () => {
    const { start, duration } = selection();
    const range = { start, duration: Math.min(duration, GIF_SECONDS) };
    if (duration > GIF_SECONDS) toast("GIF dibatasi " + GIF_SECONDS + " detik pertama dari bagian yang dipilih.");
    const blob = await sourceBlob(chosenVideoUrl(), "Mengunduh video…");
    const out = await process(blob, (input, output) => gifArgs(input, output, range), "gif", "image/gif", "Membuat GIF…");
    finish(out, fileBase() + ".gif", "GIF siap");
  });
}

function runRingtone(event) {
  job(event.currentTarget, async () => {
    const { start, duration } = selection();
    const range = { start, duration: Math.min(duration, RINGTONE_SECONDS) };
    if (duration > RINGTONE_SECONDS) toast("Nada dering dibatasi " + RINGTONE_SECONDS + " detik.");
    const blob = await sourceBlob(chosenVideoUrl(), "Mengunduh video…");
    const out = await process(blob, (input, output) => ringtoneArgs(input, output, range), "mp3", "audio/mpeg", "Membuat nada dering…");
    finish(out, fileBase() + "_nada.mp3", "Nada dering siap");
  });
}

async function grabFrame() {
  const video = $("#videoPreview");
  if (!clip || !ensure()) return;
  if (video.readyState < 2 || !video.videoWidth) return toast("Pratinjau belum siap. Putar sebentar, lalu coba lagi.", "error");
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext("2d").drawImage(video, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!blob) return toast("Gagal mengambil gambar dari video.", "error");
  saveBlob(blob, fileBase() + "_frame.jpg");
  toast("Frame disimpan (" + canvas.width + "×" + canvas.height + ").", "ok");
}

function downloadCover() {
  if (!clip || !ensure()) return;
  const cover = clip.originCover || clip.cover;
  if (!cover) return toast("Video ini tidak punya cover.", "error");
  const name = fileBase() + "_cover.jpg";
  clickDownload(proxyUrl(cover, name), name);
  toast("Cover diunduh.", "ok");
}

/* ---------- info ---------- */

async function copy(text, message) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = el("textarea", { class: "sr-only" });
    area.value = text;
    document.body.append(area);
    area.select();
    const done = document.execCommand("copy");
    area.remove();
    if (!done) return toast("Tidak bisa menyalin otomatis.", "error");
  }
  toast(message, "ok");
}

const hashtags = (text) => [...new Set(String(text || "").match(/#[\p{L}\p{N}_]+/gu) || [])];

function showInfo(data) {
  const stats = data.stats || {};
  const uploaded = data.createdAt ? new Date(data.createdAt * 1000).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : "—";
  const cells = [
    ["Diputar", formatCount(stats.plays)],
    ["Suka", formatCount(stats.likes)],
    ["Komentar", formatCount(stats.comments)],
    ["Dibagikan", formatCount(stats.shares)],
    ["Disimpan", formatCount(stats.saves)],
    ["Diunduh", formatCount(stats.downloads)],
    ["Durasi", data.duration ? formatDuration(data.duration) : "—"],
    ["Diunggah", uploaded],
    ["Wilayah", data.region || "—"]
  ];
  $("#statsGrid").replaceChildren(...cells.map(([label, value]) => el("div", {}, [el("dt", { text: label }), el("dd", { text: value })])));
  $("#captionText").textContent = data.title || "Tanpa keterangan.";
  const tags = hashtags(data.title);
  $("#hashtagBox").hidden = tags.length === 0;
  $("#hashtagList").replaceChildren(...tags.map((tag) => el("li", { text: tag })));
}

/* ---------- wiring ---------- */

export function initTools({ ensure: ensureConsent }) {
  ensure = ensureConsent;
  $("#downloadAudio").addEventListener("click", downloadAudio);
  $("#convertMp3").addEventListener("click", convertMp3);
  $("#trimStart").addEventListener("input", moved);
  $("#trimEnd").addEventListener("input", moved);
  $("#videoPreview").addEventListener("loadedmetadata", () => {
    const length = previewLength();
    if (length > 0 && Math.abs(Number($("#trimEnd").max) - length) > 0.6) setTrimRange(length);
  });
  $("#runTrim").addEventListener("click", runTrim);
  $("#runGif").addEventListener("click", runGif);
  $("#runRingtone").addEventListener("click", runRingtone);
  $("#grabFrame").addEventListener("click", grabFrame);
  $("#downloadCover").addEventListener("click", downloadCover);
  $("#copyCaption").addEventListener("click", () => clip && copy(clip.title || "", "Keterangan disalin."));
  $("#copyHashtags").addEventListener("click", () => clip && copy(hashtags(clip.title).join(" "), "Hashtag disalin."));
}

/** Fill the tabs for a freshly analysed clip. */
export function showTools(data) {
  clip = data;
  cache = null;
  const audio = $("#audioPreview");
  const music = data.media?.music;
  audio.pause();
  audio.hidden = !music;
  if (music) audio.src = proxyUrl(music, "suara", true);
  else audio.removeAttribute("src");
  $("#soundTitle").textContent = data.musicInfo?.title || "Suara asli";
  $("#soundMeta").textContent = data.musicInfo?.author || data.author?.name || "";
  setTrimRange(data.duration || 1);
  showInfo(data);
}
