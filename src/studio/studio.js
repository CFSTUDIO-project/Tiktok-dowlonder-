/*
 * The lyric studio: choose a sound, get timed lyrics (from a song search, by listening, or by
 * typing), fine-tune them, then save a video or a subtitle file.
 */
import { $, el, icon, proxyUrl, saveBlob, safeSlug, formatBytes, sleep } from "../lib/util.js";
import { initTabs, toast } from "../lib/ui.js";
import { log } from "../lib/log.js";
import { cloudStatus, transcribeWav } from "../lib/api.js";
import { runFFmpeg } from "../lib/ffmpeg.js";
import {
  cleanWords, groupWords, usesNoSpaces, rewriteLine, moveLineStart, shiftLines, linesFromText,
  formatClock, toSrt, toLrc, toTxt, planChunks, encodeWav, offsetWords, windowRms, spreadWords, fixOverlaps
} from "./lyrics.js";
import { parseLrc, placeLines } from "./lrc.js";
import { alignToClip } from "./align.js";
import { searchSongs, loadSong, fromSpotifyLink, isSpotifyLink, queryFromSound, songSubtitle } from "./songs.js";
import { paletteFromPixels } from "./palette.js";
import { LANGUAGES, guessLanguage, languageCode } from "./language.js";
import { drawLyricFrame, resetTextCache, RATIOS, THEMES, DEFAULT_THEME } from "./render.js";

const RATE = 16000;
const MAX_SECONDS = 600;
const EXPORT_SCALE = 4 / 3;
const CLOUD_CHUNK_SECONDS = 110; // about 3.5 MB of 16 kHz WAV, under the server's limit
const SILENCE = 0.002;
const VIDEO_TYPES = [
  // H.264 with AAC is what every app accepts. Plain "video/mp4" comes last: without an AAC
  // encoder the browser would put VP9 in it, which many apps cannot open.
  "video/mp4;codecs=avc1.640028,mp4a.40.2",
  "video/mp4;codecs=avc1.4d0028,mp4a.40.2",
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4"
];

const state = {
  media: null,      // { name, url, blob, isVideo, duration, samples }
  clipId: null,     // the analysed post that is loaded now
  mode: "none",     // where the lines come from: "song" | "auto" | "typed"
  lines: [],
  noSpace: false,
  song: null,       // { title, artist, duration, language, lines, offset, scale, aligned, heard, heardWith }
  cover: null,
  backdrop: null,
  palette: null,
  job: null,        // AbortController of a running download or listening job
  recording: null,
  seeking: false,
  dirty: true,
  frame: 0,
  activeRow: -1,
  activeSong: null,
  autoTitle: ""
};

let ui = null;
let currentClip = () => null;
let selectSource = () => {};
let searchJob = null;
let audioRoute = null;
let sequence = 0;

/* ---------- small helpers ---------- */

const abortError = () => Object.assign(new Error("Dibatalkan."), { name: "AbortError" });
const throwIfAborted = (signal) => { if (signal.aborted) throw abortError(); };
const engine = () => (ui.cloudRadio.checked ? "cloud" : "device");
const pickedLanguage = () => (ui.language.value === "auto" ? "" : ui.language.value);

function once(target, event, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const done = (error) => {
      clearTimeout(timer);
      target.removeEventListener(event, ok);
      if (error) reject(error); else resolve();
    };
    const ok = () => done();
    const timer = setTimeout(() => done(new Error("Terlalu lama.")), timeout);
    target.addEventListener(event, ok, { once: true });
  });
}

function loadImage(src, crossOrigin = false) {
  return new Promise((resolve) => {
    const image = new Image();
    if (crossOrigin) image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

async function fontsReady() {
  try {
    await Promise.all(["800", "700", "600"].map((weight) => document.fonts.load(weight + ' 40px "Bricolage Grotesque"')));
  } catch {
    // the fallback font is fine
  }
  resetTextCache();
}

/* ---------- status, buttons ---------- */

function showStatus(title, percent, detail = "", { cancel = true } = {}) {
  const box = ui.status;
  box.hidden = false;
  box.querySelector("strong").textContent = title;
  box.querySelector("small").textContent = detail;
  ui.cancel.hidden = !cancel;
  const known = Number.isFinite(percent);
  box.querySelector(".meter").classList.toggle("is-unknown", !known);
  box.querySelector(".meter span").style.width = known ? Math.max(0, Math.min(100, percent)) + "%" : "";
}
const hideStatus = () => { ui.status.hidden = true; };

function refreshButtons() {
  const busy = Boolean(state.job || state.recording);
  const has = Boolean(state.media);
  ui.generate.disabled = busy || !has;
  ui.manualApply.disabled = busy || !has;
  ui.autoAlign.disabled = busy || !has;
  ui.alignAlt.disabled = busy;
  ui.fromStart.disabled = busy || !has;
  ui.play.disabled = !has;
  ui.seek.disabled = !has;
  ui.useCurrent.disabled = busy || !currentClip();
  ui.file.disabled = busy;
  ui.exportVideo.querySelector("span").textContent = state.recording ? "Batalkan ekspor" : "Ekspor video";
  ui.exportVideo.disabled = Boolean(state.job) || (!state.recording && !state.lines.length);
  ui.hint.textContent = !has
    ? "Pilih suara dulu."
    : engine() === "cloud"
      ? "Audio dikirim ke server Cloud (Groq) hanya untuk dibaca, lalu dibuang."
      : "Pertama kali, model diunduh sekali saja. Audio tidak keluar dari HP.";
}

function startJob() {
  if (state.job || state.recording) {
    toast("Tunggu proses yang sedang jalan, atau batalkan dulu.", "error");
    return null;
  }
  state.job = new AbortController();
  refreshButtons();
  return state.job;
}

function endJob() {
  state.job = null;
  hideStatus();
  refreshButtons();
}

function cancelAll() {
  if (state.recording) stopRecording(true);
  state.job?.abort();
}

function report(error, job) {
  if (job?.signal.aborted || error?.name === "AbortError") toast("Dibatalkan.");
  else toast(error?.message || "Terjadi kesalahan.", "error");
}

/* ---------- drawing ---------- */

const invalidate = () => { state.dirty = true; };

function idleText() {
  if (!state.media) return "Pilih suara dulu";
  if (state.mode === "song" && !state.lines.length) return "Ketuk baris yang terdengar";
  return "Lirik muncul di sini";
}

function draw() {
  drawLyricFrame(ui.context, ui.canvas.width, ui.canvas.height, {
    lines: state.lines,
    time: ui.media.currentTime || 0,
    duration: state.media?.duration || 0,
    theme: ui.theme.value,
    video: state.media?.isVideo ? ui.media : null,
    noSpace: state.noSpace,
    palette: state.palette,
    title: ui.trackTitle.value.trim(),
    artist: ui.trackArtist.value.trim(),
    cover: state.cover,
    backdrop: state.backdrop,
    idleText: idleText()
  });
}

function updateTransport() {
  const duration = state.media?.duration || 0;
  const time = ui.media.currentTime || 0;
  if (!state.seeking) ui.seek.value = String(duration ? Math.round((time / duration) * 1000) : 0);
  ui.clock.textContent = formatClock(time) + " / " + formatClock(duration);
}

function scrollWithin(box, row) {
  if (!row) return;
  box.scrollTo({ top: row.offsetTop - box.clientHeight / 2 + row.offsetHeight / 2, behavior: "smooth" });
}

/** Marks the line being sung in the editor and, for a song, in the full song list. */
function highlight(force = false) {
  const time = ui.media.currentTime || 0;
  let row = -1;
  for (let index = 0; index < state.lines.length && state.lines[index].start <= time + 0.05; index += 1) row = index;
  if (force || row !== state.activeRow) {
    state.activeRow = row;
    [...ui.lineList.children].forEach((node, index) => { node.dataset.active = String(index === row); });
    if (!force && !ui.media.paused) scrollWithin(ui.lineList, ui.lineList.children[row]);
  }

  const song = state.song;
  let key = null;
  if (song?.aligned) {
    for (const line of song.lines) {
      if (line.start * song.scale + song.offset <= time + 0.05) key = String(line.key);
      else break;
    }
  }
  if (force || key !== state.activeSong) {
    state.activeSong = key;
    let active = null;
    for (const node of ui.songLines.children) {
      const on = node.dataset.key === key;
      node.dataset.active = String(on);
      if (on) active = node;
    }
    if (!force && !ui.media.paused) scrollWithin(ui.songLines, active);
  }
}

function loop() {
  if (!ui.dialog.open) {
    state.frame = 0;
    return;
  }
  const playing = !ui.media.paused && !ui.media.ended;
  if (playing || state.recording || state.dirty) {
    draw();
    state.dirty = false;
  }
  if (playing || state.recording) {
    updateTransport();
    highlight();
    if (state.recording && state.media.duration) {
      const percent = (ui.media.currentTime / state.media.duration) * 100;
      showStatus("Merekam video…", percent, formatClock(ui.media.currentTime) + " dari " + formatClock(state.media.duration) + ". Biarkan layar menyala.", { cancel: true });
    }
  }
  state.frame = requestAnimationFrame(loop);
}

function setPlayIcon() {
  const playing = !ui.media.paused;
  ui.play.replaceChildren(icon(playing ? "pause" : "play"));
  ui.play.setAttribute("aria-label", playing ? "Jeda" : "Putar");
}

function togglePlay() {
  if (!state.media) return toast("Pilih suara dulu (langkah 1).", "error");
  if (state.recording) return;
  if (ui.media.paused) {
    if (ui.media.ended) ui.media.currentTime = 0;
    audioRoute?.context.resume().catch(() => {});
    ui.media.play().catch(() => toast("Tidak bisa diputar. Coba ketuk sekali lagi.", "error"));
  } else {
    ui.media.pause();
  }
}

/* ---------- the sound ---------- */

async function openInElement(url) {
  const element = ui.media;
  const info = await new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      element.removeEventListener("loadedmetadata", ok);
      element.removeEventListener("error", bad);
    };
    const ok = () => { cleanup(); resolve({ duration: element.duration, isVideo: element.videoWidth > 0 }); };
    const bad = () => { cleanup(); reject(new Error("File itu tidak bisa diputar di HP ini. Coba MP3, M4A, atau MP4.")); };
    const timer = setTimeout(bad, 20000);
    element.addEventListener("loadedmetadata", ok);
    element.addEventListener("error", bad);
    element.src = url;
    element.load();
  });
  if (!Number.isFinite(info.duration)) {
    // Recordings made in a browser carry no length; seeking far ahead makes it appear.
    element.currentTime = 1e9;
    await once(element, "durationchange").catch(() => {});
    info.duration = element.duration;
    element.currentTime = 0;
  }
  return info;
}

function coverCanvas(source, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const from = { width: source.videoWidth || source.naturalWidth || source.width, height: source.videoHeight || source.naturalHeight || source.height };
  const scale = Math.max(width / from.width, height / from.height);
  canvas.getContext("2d").drawImage(source, (width - from.width * scale) / 2, (height - from.height * scale) / 2, from.width * scale, from.height * scale);
  return canvas;
}

function setCover(source) {
  state.cover = source;
  state.backdrop = null;
  state.palette = null;
  if (source) {
    try {
      state.backdrop = coverCanvas(source, 36, 64);
      state.palette = paletteFromPixels(coverCanvas(source, 32, 32).getContext("2d").getImageData(0, 0, 32, 32).data);
    } catch {
      // a picture the canvas cannot read simply gets the default colours
    }
  }
  invalidate();
}

async function frameFromVideo() {
  try {
    ui.media.currentTime = Math.min(2, state.media.duration / 3);
    await once(ui.media, "seeked", 4000);
    const scale = Math.min(1, 480 / ui.media.videoWidth);
    const canvas = coverCanvas(ui.media, Math.round(ui.media.videoWidth * scale), Math.round(ui.media.videoHeight * scale));
    ui.media.currentTime = 0;
    return canvas;
  } catch {
    return null;
  }
}

function setTitle(title, artist) {
  ui.trackTitle.value = title || "";
  ui.trackArtist.value = artist || "";
  state.autoTitle = ui.trackTitle.value;
  invalidate();
}

const titleIsUntouched = () => !ui.trackTitle.value || ui.trackTitle.value === state.autoTitle;

async function setMedia(blob, { name, cover = "", sound = null, clipId = null } = {}) {
  ui.media.pause();
  const url = URL.createObjectURL(blob);
  let info;
  try {
    info = await openInElement(url);
  } catch (error) {
    URL.revokeObjectURL(url);
    if (state.media) openInElement(state.media.url).catch(() => {});
    throw error;
  }
  if (info.duration > MAX_SECONDS + 1) {
    URL.revokeObjectURL(url);
    if (state.media) openInElement(state.media.url).catch(() => {});
    throw new Error("Maksimal 10 menit. Potong dulu audionya.");
  }
  if (state.media) URL.revokeObjectURL(state.media.url);
  state.media = { name, url, blob, isVideo: info.isVideo, duration: info.duration, samples: null };
  state.clipId = clipId;
  ui.picked.hidden = false;
  ui.picked.textContent = name + " · " + formatClock(info.duration, 0) + (info.isVideo ? " · video" : " · audio");

  // Lyrics made for the previous sound do not belong to this one.
  if (state.mode === "auto") {
    state.mode = "none";
    state.lines = [];
  }
  if (state.mode === "typed" && ui.manual.value.trim()) applyTypedText(ui.manual.value);
  if (state.song) {
    Object.assign(state.song, { aligned: null, heard: null, offset: 0, scale: 1 });
    if (isFullSong()) state.song.aligned = { kind: "full" };
    state.lines = state.mode === "song" ? placeSong() : state.lines;
  }

  setCover(null);
  if (cover) {
    const image = await loadImage(proxyUrl(cover, "cover", true));
    if (image) setCover(image);
  }
  if (!state.cover && info.isVideo) setCover(await frameFromVideo());

  const song = queryFromSound(sound);
  if (!state.song && titleIsUntouched()) setTitle(song ? sound.title : "", song ? sound.author : "");
  if (song && !ui.query.value) {
    ui.query.value = song;
    search();
  }
  updateTransport();
  invalidate();
}

async function useCurrent() {
  const clip = currentClip();
  if (!clip) return toast("Analisis link dulu di halaman utama.", "error");
  const job = startJob();
  if (!job) return;
  try {
    showStatus("Mengambil video dari TikTok…", 0, clip.title);
    const blob = await clip.load((percent, detail) => showStatus("Mengambil video dari TikTok…", percent, detail), job.signal);
    throwIfAborted(job.signal);
    await setMedia(blob, { name: clip.title, cover: clip.cover, sound: clip.sound, clipId: clip.id });
  } catch (error) {
    report(error, job);
  } finally {
    endJob();
    refresh();
  }
}

async function useFile(file) {
  if (!file) return;
  const job = startJob();
  if (!job) return;
  try {
    showStatus("Membuka file…", null, file.name, { cancel: false });
    await setMedia(file, { name: file.name });
  } catch (error) {
    report(error, job);
  } finally {
    endJob();
    refresh();
  }
}

/* ---------- listening ---------- */

async function decodeSound(blob) {
  const Context = window.AudioContext || window.webkitAudioContext;
  const context = new Context();
  try {
    try {
      return await context.decodeAudioData(await blob.arrayBuffer());
    } catch {
      // Some containers the audio decoder cannot read; let FFmpeg pull the sound out.
      const wav = await runFFmpeg(blob, (input, output) => ["-i", input, "-vn", "-ac", "1", "-ar", String(RATE), "-f", "wav", output],
        { ext: "wav", type: "audio/wav", onProgress: (percent, detail) => showStatus("Mengambil suara…", percent, detail, { cancel: false }) });
      return await context.decodeAudioData(await wav.arrayBuffer());
    }
  } finally {
    context.close?.().catch(() => {});
  }
}

async function getSamples(job) {
  if (state.media.samples) return state.media.samples;
  showStatus("Menyiapkan audio…", null, "Mengubah suara ke bentuk yang bisa dibaca mesin");
  const decoded = await decodeSound(state.media.blob);
  throwIfAborted(job.signal);
  if (decoded.duration > MAX_SECONDS + 1) throw new Error("Maksimal 10 menit. Potong dulu audionya.");
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const offline = new Offline(1, Math.max(1, Math.ceil(decoded.duration * RATE)), RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  throwIfAborted(job.signal);
  state.media.samples = rendered.getChannelData(0).slice();
  return state.media.samples;
}

const segmentWords = (segments, language) =>
  (segments || []).flatMap((segment) => spreadWords(segment.text, segment.start, segment.end, { noSpace: usesNoSpaces(language) }));

async function sendChunk(wav, job, language) {
  try {
    return await transcribeWav(wav, { language, signal: job.signal });
  } catch (error) {
    const waitable = (error.code === "UPSTREAM_LIMIT" || error.code === "RATE_LIMITED") && error.retryAfter && error.retryAfter <= 30;
    if (!waitable) throw error;
    showStatus("Menunggu batas gratis…", null, "Coba lagi dalam " + error.retryAfter + " detik");
    await sleep(error.retryAfter * 1000);
    throwIfAborted(job.signal);
    return transcribeWav(wav, { language, signal: job.signal });
  }
}

async function cloudWords(samples, job, language) {
  const pieces = planChunks(samples, RATE, { maxSeconds: CLOUD_CHUNK_SECONDS, searchSeconds: 10, minSeconds: 30 });
  const words = [];
  let heard = "";
  for (let index = 0; index < pieces.length; index += 1) {
    throwIfAborted(job.signal);
    const [from, to] = pieces[index];
    showStatus("Mendengarkan (Cloud)…", (index / pieces.length) * 100, "Bagian " + (index + 1) + " dari " + pieces.length);
    const chunk = samples.subarray(from, to);
    if (windowRms(chunk, 0, chunk.length) < SILENCE) continue;
    const result = await sendChunk(encodeWav(chunk, RATE), job, language);
    heard ||= languageCode(result.language);
    const list = result.words?.length ? result.words : segmentWords(result.segments, heard || language);
    words.push(...offsetWords(list, from / RATE));
  }
  return { words, language: heard || language };
}

/* The on-device model runs in a worker so the page stays responsive. */
let worker = null;
let loadedModel = "";
let waiting = null;
const downloads = new Map();

function stopWorker() {
  worker?.terminate();
  worker = null;
  loadedModel = "";
}

function settle(ok, value) {
  const pending = waiting;
  waiting = null;
  if (!pending) return;
  if (ok) pending.resolve(value);
  else pending.reject(value);
}

function showDownload(info) {
  if (!info?.file || !(info.total > 0)) return;
  downloads.set(info.file, { loaded: info.loaded || 0, total: info.total });
  let loaded = 0;
  let total = 0;
  for (const item of downloads.values()) {
    loaded += item.loaded;
    total += item.total;
  }
  showStatus("Mengunduh model lirik…", (loaded / total) * 100, formatBytes(loaded) + " dari " + formatBytes(total) + " · sekali saja");
}

function startWorker() {
  worker = new Worker("/lyrics-worker.js", { type: "module" });
  worker.onmessage = ({ data }) => {
    if (data.type === "download") showDownload(data.info);
    else if (data.type === "ready") settle(true);
    else if (data.type === "result" && data.id === waiting?.id) settle(true, data.words);
    else if (data.type === "error") settle(false, new Error(data.message || "Mesin lirik gagal."));
  };
  worker.onerror = () => {
    settle(false, new Error("Mesin lirik gagal dimuat. Cek koneksi lalu coba lagi."));
    stopWorker();
  };
}

function ask(message, job, transfer = []) {
  return new Promise((resolve, reject) => {
    if (job.signal.aborted) return reject(abortError());
    const abort = () => {
      stopWorker();
      waiting = null;
      reject(abortError());
    };
    const finish = (callback) => (value) => {
      job.signal.removeEventListener("abort", abort);
      callback(value);
    };
    job.signal.addEventListener("abort", abort, { once: true });
    waiting = { id: message.id, resolve: finish(resolve), reject: finish(reject) };
    worker.postMessage(message, transfer);
  });
}

async function deviceWords(samples, job, language) {
  if (!worker) startWorker();
  if (loadedModel !== ui.model.value) {
    downloads.clear();
    showStatus("Menyiapkan mesin lirik…", null, "Pertama kali mengunduh model, sekali saja");
    await ask({ type: "load", model: ui.model.value }, job);
    loadedModel = ui.model.value;
  }
  const code = language || "id";
  const pieces = planChunks(samples, RATE);
  const words = [];
  for (let index = 0; index < pieces.length; index += 1) {
    throwIfAborted(job.signal);
    const [from, to] = pieces[index];
    showStatus("Mendengarkan di HP-mu…", (index / pieces.length) * 100, "Bagian " + (index + 1) + " dari " + pieces.length + ". Biarkan layar menyala.");
    if (windowRms(samples, from, to) < SILENCE) continue;
    const audio = samples.slice(from, to);
    const list = await ask({ type: "run", id: ++sequence, audio, language: code }, job, [audio.buffer]);
    words.push(...offsetWords(list, from / RATE));
  }
  return { words, language: code };
}

async function listen(job, language) {
  const samples = await getSamples(job);
  return engine() === "cloud" ? cloudWords(samples, job, language) : deviceWords(samples, job, language);
}

async function generate() {
  if (!state.media) return toast("Pilih suara dulu (langkah 1).", "error");
  const job = startJob();
  if (!job) return;
  try {
    const { words, language } = await listen(job, pickedLanguage());
    state.noSpace = usesNoSpaces(language);
    const lines = groupWords(cleanWords(words), { noSpace: state.noSpace });
    if (!lines.length) throw new Error("Tidak ada vokal yang terbaca. Coba model lain, pilih bahasa yang benar, atau pakai “Cari lagu”.");
    state.mode = "auto";
    state.lines = lines;
    toast(lines.length + " baris dibuat. Periksa dan rapikan di langkah 3.", "ok");
  } catch (error) {
    report(error, job);
  } finally {
    endJob();
    refresh();
  }
}

/* ---------- songs ---------- */

const scaled = (line, scale) => (scale === 1 ? line : {
  ...line,
  start: line.start * scale,
  end: line.end * scale,
  words: line.words.map((word) => ({ ...word, start: word.start * scale, end: word.end * scale }))
});

const isFullSong = () => Boolean(state.media && state.song?.duration && state.media.duration >= state.song.duration - 8);

/** The song's lines moved onto the clip. Empty until the song has been lined up. */
function placeSong() {
  const { lines, offset, scale, aligned } = state.song;
  if (!aligned) return [];
  const limit = state.media ? state.media.duration + 0.3 : Infinity;
  return placeLines(lines.map((line) => scaled(line, scale)), offset, limit);
}

/** Writes hand edits made on the clip back into the song's own timing. */
function writeBack(changed) {
  const song = state.song;
  if (!song || state.mode !== "song" || !changed.length) return;
  const back = (time) => (time - song.offset) / song.scale;
  const byKey = new Map(changed.map((line) => [line.key, line]));
  song.lines = song.lines
    .map((source) => {
      const shown = byKey.get(source.key);
      if (!shown) return source;
      return { ...source, text: shown.text, start: back(shown.start), end: back(shown.end), words: shown.words.map((word) => ({ ...word, start: back(word.start), end: back(word.end) })) };
    })
    .sort((a, b) => a.start - b.start);
}

function commit(next) {
  const before = new Set(state.lines);
  state.lines = next;
  writeBack(next.filter((line) => !before.has(line)));
}

function songMessage(text) {
  ui.songStatus.textContent = text;
}

function resultRow(song) {
  const button = el("button", { class: "song", type: "button" }, [
    el("span", { class: "song-main" }, [el("strong", { text: song.title }), el("small", { text: songSubtitle(song) })]),
    el("span", { class: song.synced ? "badge badge-sync" : "badge", text: song.synced ? "Sinkron" : "Teks saja" })
  ]);
  button.addEventListener("click", () => pickSong(song));
  return el("li", {}, [button]);
}

async function search() {
  const text = ui.query.value.trim();
  if (text.length < 2) return songMessage("Ketik judul lagu dan artis, atau tempel link Spotify.");
  searchJob?.abort();
  searchJob = new AbortController();
  const { signal } = searchJob;
  songMessage("Mencari…");
  ui.results.replaceChildren();
  try {
    let results;
    if (isSpotifyLink(text)) {
      const found = await fromSpotifyLink(text, signal);
      results = found.results;
      const named = [found.source.title, found.source.artist].filter(Boolean).join(" — ");
      songMessage(results.length ? "Dari Spotify: " + named + ". Pilih versinya." : "Tidak ada lirik untuk " + named + ". Coba ketik judulnya.");
      if (found.source.cover) {
        const image = await loadImage(found.source.cover, true);
        if (image && !signal.aborted) setCover(image);
      }
    } else {
      results = await searchSongs(text, signal);
      songMessage(results.length ? "Pilih versinya. “Sinkron” artinya waktunya sudah ada." : "Tidak ketemu. Coba judul saja, tambah nama artis, atau pakai “Dengar otomatis”.");
    }
    if (!signal.aborted) ui.results.replaceChildren(...results.map(resultRow));
  } catch (error) {
    if (!signal.aborted) songMessage(error.message);
  }
}

async function pickSong(choice) {
  const job = startJob();
  if (!job) return;
  try {
    showStatus("Mengambil lirik…", null, choice.title);
    const song = await loadSong(choice.id, job.signal);
    const language = guessLanguage(song.synced || song.plain);
    if (!song.synced) {
      ui.manual.value = song.plain;
      setTitle(song.title, song.artist);
      selectSource("src-tab-type");
      toast("Lagu ini cuma punya teks tanpa waktu. Hapus baris yang tidak ada di klipmu, lalu ketuk “Pakai lirik ini”.");
      return;
    }
    const noSpace = usesNoSpaces(language);
    const parsed = parseLrc(song.synced, { duration: song.duration, noSpace });
    if (!parsed.lines.length) throw new Error("Lirik lagu ini kosong. Pilih versi lain.");
    state.noSpace = noSpace;
    state.song = {
      title: song.title, artist: song.artist, duration: song.duration, language,
      lines: parsed.lines.map((line, key) => ({ ...line, key })), offset: 0, scale: 1, aligned: null, heard: null, heardWith: ""
    };
    state.mode = "song";
    if (isFullSong()) state.song.aligned = { kind: "full" };
    state.lines = placeSong();
    setTitle(song.title, song.artist);
    ui.results.replaceChildren();
    songMessage("Lagu dipilih. Cari lagi kalau mau ganti.");
  } catch (error) {
    report(error, job);
  } finally {
    endJob();
    refresh();
  }
}

/** The person tapped a song line: it is the one being sung right now. */
function anchorSong(key) {
  if (!state.media) return toast("Pilih suara dulu (langkah 1).", "error");
  const song = state.song;
  const line = song.lines.find((item) => item.key === key);
  if (!line) return;
  song.offset = ui.media.currentTime - line.start * song.scale;
  song.aligned = { kind: "manual", text: line.text };
  state.mode = "song";
  state.lines = placeSong();
  refresh();
}

function startFromTop() {
  const song = state.song;
  if (!song) return;
  Object.assign(song, { offset: 0, scale: 1, aligned: { kind: "full" } });
  state.mode = "song";
  state.lines = placeSong();
  refresh();
}

async function autoAlign(pick = 0) {
  const song = state.song;
  if (!song) return;
  if (!state.media) return toast("Pilih suara dulu (langkah 1).", "error");
  const job = startJob();
  if (!job) return;
  try {
    const language = engine() === "cloud" ? song.language || pickedLanguage() : song.language || pickedLanguage() || "id";
    const heardWith = [engine(), ui.model.value, language, state.media.url].join("|");
    if (!song.heard || song.heardWith !== heardWith) {
      const { words } = await listen(job, language);
      song.heard = cleanWords(words);
      song.heardWith = heardWith;
    }
    const result = alignToClip(song.heard, song.lines, { clipDuration: state.media.duration, pick });
    if (!result) throw new Error("Suaranya tidak cocok dengan lirik ini (musiknya terlalu keras, atau lagunya beda). Ketuk baris yang terdengar di daftar.");

    // Keep the finer word timing the listener found, converted back to song time.
    for (const line of result.lines) {
      if (line.estimated !== false) continue;
      const source = song.lines.find((item) => item.key === line.key);
      if (source) source.words = line.words.map((word) => ({ ...word, start: (word.start - result.offset) / result.scale, end: (word.end - result.offset) / result.scale }));
    }
    Object.assign(song, {
      offset: result.offset,
      scale: result.scale,
      aligned: { kind: "auto", matched: result.matched, confidence: result.confidence, options: result.options, picked: result.picked }
    });
    state.mode = "song";
    state.lines = placeSong();
    toast(result.confidence === "rendah" ? "Sudah disejajarkan, tapi belum yakin. Dengarkan dan koreksi kalau meleset." : "Sudah sejajar. Putar untuk cek.", result.confidence === "rendah" ? "info" : "ok");
  } catch (error) {
    report(error, job);
  } finally {
    endJob();
    refresh();
  }
}

/* ---------- typed lyrics ---------- */

function applyTypedText(raw) {
  const isLrc = /^\s*\[\d{1,3}:\d{2}/m.test(raw);
  const noSpace = usesNoSpaces(guessLanguage(raw));
  const lines = isLrc
    ? placeLines(parseLrc(raw, { duration: state.media.duration, noSpace }).lines, 0, state.media.duration + 0.3)
    : linesFromText(raw, state.media.duration, { noSpace });
  if (!lines.length) return false;
  state.noSpace = noSpace;
  state.mode = "typed";
  state.lines = lines;
  return true;
}

function applyTyped() {
  if (!state.media) return toast("Pilih suara dulu (langkah 1).", "error");
  if (!ui.manual.value.trim()) return toast("Tulis liriknya dulu.", "error");
  if (!applyTypedText(ui.manual.value)) return toast("Tidak ada baris yang bisa dipakai.", "error");
  refresh();
  toast(state.lines.length + " baris siap. Atur waktunya di langkah 3.", "ok");
}

/* ---------- editor ---------- */

function focusLine(index, part) {
  const row = ui.lineList.children[index];
  row?.querySelector(part === "time" ? ".line-time" : "input")?.focus({ preventScroll: true });
}

function editLine(index, text) {
  if (!text.trim()) return removeLine(index);
  const next = state.lines.slice();
  next[index] = rewriteLine(next[index], text, { noSpace: state.noSpace });
  commit(next);
  renderSongPanel();
  invalidate();
}

function removeLine(index) {
  const line = state.lines[index];
  state.lines = state.lines.filter((_, at) => at !== index);
  if (state.mode === "song") state.song.lines = state.song.lines.filter((source) => source.key !== line.key);
  refresh();
}

/** The clock button on a line: that line starts at the current position. */
function retime(index) {
  if (!state.media) return;
  const line = state.lines[index];
  const time = ui.media.currentTime || 0;
  if (state.mode === "song" && ui.moveAll.checked) {
    anchorSong(line.key);
  } else {
    const next = state.lines.slice();
    next[index] = moveLineStart(line, time);
    commit(fixOverlaps(next));
    refresh();
    focusLine(state.lines.findIndex((item) => item.text === line.text && Math.abs(item.start - time) < 0.5), "time");
  }
}

function addLine() {
  if (!state.media) return;
  const start = Math.max(0, ui.media.currentTime || 0);
  const following = state.lines.find((line) => line.start > start + 0.05);
  const end = Math.max(start + 0.4, Math.min(start + 2.5, following ? following.start - 0.05 : state.media.duration));
  const line = { start, end, text: "Baris baru", words: spreadWords("Baris baru", start, end), key: "baru-" + (sequence += 1) };
  if (state.mode === "song") state.song.lines = [...state.song.lines, line];
  commit(fixOverlaps([...state.lines, line]));
  refresh();
  const index = state.lines.findIndex((item) => item.key === line.key);
  focusLine(index, "text");
  ui.lineList.children[index]?.querySelector("input")?.select();
}

function shift(delta) {
  if (state.mode === "song") {
    state.song.offset += delta;
    state.lines = placeSong();
  } else {
    state.lines = shiftLines(state.lines, delta);
  }
  refresh();
}

function lineRow(line, index) {
  const time = el("button", { class: "line-time", type: "button", text: formatClock(line.start), "aria-label": "Mulai baris " + (index + 1) + " di posisi sekarang" });
  time.addEventListener("click", () => retime(index));
  const input = el("input", { type: "text", value: line.text, "aria-label": "Teks baris " + (index + 1), spellcheck: "false", autocomplete: "off" });
  input.addEventListener("change", () => editLine(index, input.value));
  const remove = el("button", { class: "icon-button", type: "button", "aria-label": "Hapus baris " + (index + 1) }, [icon("trash")]);
  remove.addEventListener("click", () => removeLine(index));
  return el("li", { class: "line" }, [time, input, remove]);
}

function renderEditor() {
  ui.editor.hidden = state.lines.length === 0;
  ui.moveAllRow.hidden = state.mode !== "song";
  ui.lineList.replaceChildren(...state.lines.map(lineRow));
}

/* ---------- the chosen song ---------- */

function alignSummary(song) {
  const aligned = song.aligned;
  if (!state.media) return ["unknown", "Pilih suara dulu di langkah 1, lalu sejajarkan."];
  if (!aligned) return ["warn", "Belum sejajar. Putar klipnya, lalu ketuk baris yang sedang terdengar di daftar bawah. Atau coba “Sejajarkan otomatis”."];
  if (aligned.kind === "full") return ["good", "Memakai waktu asli lagunya. Kalau meleset, ketuk baris yang sedang terdengar."];
  if (aligned.kind === "manual") return ["good", "Disejajarkan dari baris “" + aligned.text + "”."];
  const tone = aligned.confidence === "rendah" ? "warn" : "good";
  return [tone, "Sejajar otomatis: " + aligned.matched + " baris cocok, keyakinan " + aligned.confidence + "." + (tone === "warn" ? " Cek dengan telingamu." : "")];
}

function renderSongPanel() {
  const song = state.song;
  ui.chosen.hidden = !song;
  if (!song) return;
  ui.chosenTitle.textContent = song.title;
  ui.chosenArtist.textContent = song.artist;
  const [tone, text] = alignSummary(song);
  ui.alignStatus.dataset.tone = tone;
  ui.alignStatus.textContent = text;
  ui.alignAlt.hidden = !(song.aligned?.kind === "auto" && song.aligned.options > 1);
  ui.fromStart.hidden = Boolean(song.aligned);
  ui.alignHint.textContent = "“Sejajarkan otomatis” memakai " + (engine() === "cloud" ? "mode Cloud" : "model di HP-mu") + " (ganti di tab Dengar otomatis).";

  const scroll = ui.songLines.scrollTop;
  ui.songLines.replaceChildren(...song.lines.map((line) => {
    const button = el("button", { class: "song-line", type: "button" }, [
      el("span", { class: "song-time", text: formatClock(line.start, 0) }),
      el("span", { text: line.text })
    ]);
    button.addEventListener("click", () => anchorSong(line.key));
    return el("li", { "data-key": String(line.key) }, [button]);
  }));
  ui.songLines.scrollTop = scroll;
}

function refresh() {
  renderEditor();
  renderSongPanel();
  refreshButtons();
  highlight(true);
  invalidate();
}

/* ---------- saving ---------- */

function saveText(kind) {
  if (!state.lines.length) return toast("Belum ada lirik.", "error");
  const title = ui.trackTitle.value.trim();
  const body = kind === "srt" ? toSrt(state.lines) : kind === "lrc" ? toLrc(state.lines, { title }) : toTxt(state.lines);
  const name = safeSlug(title, 30, "lirik") + "." + kind;
  saveBlob(new Blob([body], { type: "text/plain;charset=utf-8" }), name);
  toast("Tersimpan: " + name, "ok");
}

/** Sends the media element's sound to both the speakers and the recorder. Only possible once per element. */
function routeAudio() {
  if (audioRoute) return audioRoute;
  const Context = window.AudioContext || window.webkitAudioContext;
  const context = new Context();
  const source = context.createMediaElementSource(ui.media);
  const output = context.createMediaStreamDestination();
  source.connect(context.destination);
  source.connect(output);
  audioRoute = { context, output };
  return audioRoute;
}

function applyRatio() {
  const [width, height] = RATIOS[ui.ratio.value];
  ui.canvas.width = width;
  ui.canvas.height = height;
  ui.wrap.style.aspectRatio = width + " / " + height;
    ui.wrap.style.setProperty("--ar", String(width / height));
  invalidate();
}

function stopRecording(cancelled) {
  const recording = state.recording;
  if (!recording || recording.recorder.state === "inactive") return;
  recording.cancelled = cancelled;
  ui.media.pause();
  recording.recorder.stop();
}

async function exportVideo() {
  if (state.recording) return stopRecording(true);
  if (state.job) return toast("Tunggu proses yang sedang jalan dulu.", "error");
  if (!state.media) return toast("Pilih suara dulu (langkah 1).", "error");
  if (!state.lines.length) return toast("Belum ada lirik untuk direkam.", "error");
  if (!window.MediaRecorder || !ui.canvas.captureStream) return toast("Browser ini tidak bisa merekam video. Simpan SRT atau LRC saja.", "error");

  let route;
  try {
    route = routeAudio();
    await route.context.resume();
  } catch {
    return toast("Suara tidak bisa disambungkan ke perekam di browser ini.", "error");
  }

  const mimeType = VIDEO_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) || "";
  const [width, height] = RATIOS[ui.ratio.value];
  ui.media.pause();
  ui.canvas.width = Math.round(width * EXPORT_SCALE);
  ui.canvas.height = Math.round(height * EXPORT_SCALE);
  if (ui.media.currentTime > 0.01) {
    ui.media.currentTime = 0;
    await once(ui.media, "seeked").catch(() => {});
  }
  await fontsReady();
  draw();

  const stream = ui.canvas.captureStream(30);
  let recorder;
  try {
    recorder = new MediaRecorder(new MediaStream([...stream.getVideoTracks(), ...route.output.stream.getAudioTracks()]), {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 6_000_000,
      audioBitsPerSecond: 160_000
    });
  } catch {
    applyRatio();
    return toast("Perekam video tidak bisa dimulai di browser ini.", "error");
  }
  const chunks = [];
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
  const recording = { recorder, cancelled: false, lock: null };
  state.recording = recording;
  refreshButtons();
  try {
    recording.lock = await navigator.wakeLock?.request("screen");
  } catch {
    // not allowed; the hint already asks to keep the screen on
  }
  const end = () => stopRecording(false);
  ui.media.addEventListener("ended", end);
  recorder.start(500);
  try {
    await ui.media.play();
  } catch {
    stopRecording(true);
  }
  if (!state.frame) loop();
  await stopped;

  ui.media.removeEventListener("ended", end);
  stream.getTracks().forEach((track) => track.stop());
  recording.lock?.release?.().catch(() => {});
  state.recording = null;
  applyRatio();
  hideStatus();
  refreshButtons();
  if (recording.cancelled) return toast("Ekspor dibatalkan.");

  const type = recorder.mimeType || mimeType || "video/webm";
  const extension = type.includes("mp4") ? "mp4" : "webm";
  const name = "Tiktok_lirik_" + safeSlug(ui.trackTitle.value, 24, "video") + "." + extension;
  saveBlob(new Blob(chunks, { type }), name);
  log("Video lirik tersimpan: " + name, "success");
  toast("Video tersimpan: " + name + (extension === "webm" ? " (format WebM)" : ""), "ok");
}

/* ---------- setup ---------- */

function fillSelects() {
  ui.theme.replaceChildren(...Object.entries(THEMES).map(([value, theme]) => el("option", { value, text: theme.label })));
  ui.theme.value = DEFAULT_THEME;
  const ratioNames = { "9:16": "9:16 (TikTok)", "1:1": "1:1 (kotak)", "16:9": "16:9 (lebar)" };
  ui.ratio.replaceChildren(...Object.keys(RATIOS).map((value) => el("option", { value, text: ratioNames[value] || value })));
  ui.language.replaceChildren(el("option", { value: "auto", text: "Otomatis" }), ...LANGUAGES.map(([value, text]) => el("option", { value, text })));
  ui.language.value = "id";
}

function syncEngine() {
  const device = engine() === "device";
  ui.modelBox.hidden = !device;
  ui.language.querySelector('option[value="auto"]').disabled = device;
  if (device && ui.language.value === "auto") ui.language.value = "id";
  refresh();
}

async function checkCloud() {
  const { cloud } = await cloudStatus();
  ui.cloudRadio.disabled = !cloud;
  ui.cloudNote.textContent = cloud ? "lebih akurat dan cepat, bahasa terdeteksi sendiri" : "belum aktif (butuh GROQ_API_KEY gratis di Vercel)";
  if (cloud) {
    ui.cloudRadio.checked = true;
    ui.language.value = "auto";
  }
  syncEngine();
}

/** getCurrent() returns the analysed clip ({ id, title, cover, sound, load }) or null. */
export function initStudio({ getCurrent }) {
  currentClip = getCurrent;
  ui = {
    dialog: $("#studio"), close: $("#studioClose"), canvas: $("#lyricCanvas"), wrap: $("#canvasWrap"), media: $("#studioMedia"),
    play: $("#studioPlay"), seek: $("#studioSeek"), clock: $("#studioClock"), theme: $("#studioTheme"), ratio: $("#studioRatio"),
    trackTitle: $("#trackTitle"), trackArtist: $("#trackArtist"),
    file: $("#studioFile"), useCurrent: $("#studioUseCurrent"), picked: $("#studioPicked"),
    songForm: $("#songForm"), query: $("#songQuery"), songStatus: $("#songStatus"), results: $("#songResults"),
    chosen: $("#songChosen"), chosenTitle: $("#chosenTitle"), chosenArtist: $("#chosenArtist"), alignStatus: $("#alignStatus"),
    autoAlign: $("#autoAlign"), alignAlt: $("#alignAlt"), fromStart: $("#fromStart"), alignHint: $("#alignHint"), songLines: $("#songLines"),
    cloudRadio: $('input[name="engine"][value="cloud"]'), cloudNote: $("#cloudNote"), language: $("#studioLanguage"), model: $("#studioModel"),
    modelBox: $("#modelBox"), generate: $("#studioGenerate"), hint: $("#studioHint"),
    manual: $("#manualText"), manualApply: $("#manualApply"),
    editor: $("#studioEditor"), lineList: $("#lineList"), moveAll: $("#moveAll"), moveAllRow: $("#moveAllRow"),
    exportVideo: $("#exportVideo"), status: $("#studioStatus"), cancel: $("#studioCancel")
  };
  ui.context = ui.canvas.getContext("2d");
  fillSelects();
  applyRatio();
  selectSource = initTabs(ui.dialog.querySelector('[role="tablist"]'));

  ui.close.addEventListener("click", () => ui.dialog.close());
  ui.dialog.addEventListener("close", () => {
    ui.media.pause();
    cancelAll();
    searchJob?.abort();
  });
  ui.cancel.addEventListener("click", cancelAll);
  ui.play.addEventListener("click", togglePlay);
  ui.wrap.addEventListener("click", togglePlay);
  ui.seek.addEventListener("input", () => {
    state.seeking = true;
    if (state.media) ui.media.currentTime = (Number(ui.seek.value) / 1000) * state.media.duration;
  });
  ui.seek.addEventListener("change", () => { state.seeking = false; });
  for (const event of ["play", "pause", "ended"]) ui.media.addEventListener(event, () => { setPlayIcon(); invalidate(); });
  for (const event of ["seeked", "loadeddata", "timeupdate"]) ui.media.addEventListener(event, () => { updateTransport(); highlight(); invalidate(); });
  ui.theme.addEventListener("change", invalidate);
  ui.ratio.addEventListener("change", applyRatio);
  for (const input of [ui.trackTitle, ui.trackArtist]) input.addEventListener("input", invalidate);
  ui.file.addEventListener("change", () => {
    useFile(ui.file.files[0]);
    ui.file.value = "";
  });
  ui.useCurrent.addEventListener("click", useCurrent);
  ui.songForm.addEventListener("submit", (event) => {
    event.preventDefault();
    search();
  });
  ui.autoAlign.addEventListener("click", () => autoAlign(0));
  ui.alignAlt.addEventListener("click", () => autoAlign((state.song.aligned.picked + 1) % state.song.aligned.options));
  ui.fromStart.addEventListener("click", startFromTop);
  for (const radio of ui.dialog.querySelectorAll('input[name="engine"]')) radio.addEventListener("change", syncEngine);
  ui.generate.addEventListener("click", generate);
  ui.manualApply.addEventListener("click", applyTyped);
  $("#shiftBack").addEventListener("click", () => shift(-0.2));
  $("#shiftForward").addEventListener("click", () => shift(0.2));
  $("#addLine").addEventListener("click", addLine);
  ui.exportVideo.addEventListener("click", exportVideo);
  for (const kind of ["srt", "lrc", "txt"]) $("#export" + kind[0].toUpperCase() + kind.slice(1)).addEventListener("click", () => saveText(kind));

  document.addEventListener("visibilitychange", () => {
    const recording = state.recording;
    if (!recording) return;
    if (document.hidden) {
      ui.media.pause();
      if (recording.recorder.state === "recording") recording.recorder.pause();
    } else {
      if (recording.recorder.state === "paused") recording.recorder.resume();
      ui.media.play().catch(() => {});
    }
  });

  let cloudChecked = false;
  function open({ current = false } = {}) {
    if (!ui.dialog.open) ui.dialog.showModal();
    if (!cloudChecked) {
      cloudChecked = true;
      checkCloud();
    }
    fontsReady().then(invalidate);
    refresh();
    updateTransport();
    if (!state.frame) loop();
    const clip = currentClip();
    if (current && clip && clip.id !== state.clipId) useCurrent();
  }

  return { open, refresh: () => refreshButtons() };
}
