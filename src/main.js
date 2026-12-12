import { FFmpeg } from "@ffmpeg/ffmpeg";
import { toBlobURL } from "@ffmpeg/util";
import "./style.css";

const $ = (selector) => document.querySelector(selector);
const state = {
  media: null,
  tab: "video",
  quality: "standard",
  ffmpeg: null,
  ffmpegLoading: null,
  currentBlobUrl: null,
  completed: { video: false, music: false },
  progressListener: null,
  noticeTimer: null
};

const form = $("#analyzeForm");
const urlInput = $("#tiktokUrl");
const analyzeButton = $("#analyzeButton");
const resultSection = $("#resultSection");
const progressSection = $("#progressSection");
const notice = $("#notice");
const downloadButton = $("#downloadButton");

function setApiStatus(text, online = false) {
  $("#apiStatus").textContent = text;
  $(".api-indicator").classList.toggle("online", online);
}

function showNotice(message, type = "info") {
  notice.hidden = false;
  notice.textContent = message;
  notice.className = "notice " + type;
  clearTimeout(state.noticeTimer);
  state.noticeTimer = setTimeout(() => { notice.hidden = true; }, 6500);
}

function setBusy(button, busy, label) {
  button.disabled = busy;
  button.classList.toggle("is-loading", busy);
  const span = button.querySelector("span");
  if (span && label) span.textContent = label;
}

function formatBytes(value) {
  if (!Number.isFinite(value) || value <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return (value / (1024 ** index)).toFixed(index === 0 ? 0 : 1) + " " + units[index];
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const min = Math.floor(seconds / 60);
  const sec = Math.floor(seconds % 60).toString().padStart(2, "0");
  return min + ":" + sec;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "soon";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "in less than a minute";
  if (minutes < 60) return "in about " + minutes + " min";
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return "in about " + hours + " hr";
  return "in about " + Math.floor(hours / 24) + " days";
}

function setProgress({ title, stage, detail, percent = null, stageKey = "analysis", visible = true }) {
  progressSection.hidden = !visible;
  if (!visible) return;
  $("#progressTitle").textContent = title || "Preparing your file";
  $("#progressStage").textContent = stage || "Working";
  $("#progressDetail").textContent = detail || "";
  const fill = $("#progressFill");
  const percentLabel = $("#progressPercent");
  if (Number.isFinite(percent)) {
    const value = Math.max(0, Math.min(100, percent));
    fill.classList.remove("is-indeterminate");
    fill.style.width = value.toFixed(1) + "%";
    percentLabel.textContent = Math.round(value) + "%";
  } else {
    fill.classList.add("is-indeterminate");
    fill.style.width = "";
    percentLabel.textContent = "LIVE";
  }

  const order = ["analysis", "transfer", "process", "export"];
  const current = order.indexOf(stageKey);
  document.querySelectorAll(".stage").forEach((item) => {
    const index = order.indexOf(item.dataset.stage);
    item.classList.toggle("active", index === current);
    item.classList.toggle("done", index >= 0 && current > index);
  });
}

function hideProgress() {
  setProgress({ visible: false });
}

function validTikTokUrl(value) {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    return parsed.protocol === "https:" && (host === "tiktok.com" || host.endsWith(".tiktok.com"));
  } catch {
    return false;
  }
}

function mediaProxyUrl(remoteUrl, filename = "Tiktok_downloader", inline = false) {
  const params = new URLSearchParams({ url: remoteUrl, name: filename });
  if (inline) params.set("inline", "1");
  return "/api/media?" + params.toString();
}

function showQuota(quota) {
  if (!quota || (quota.periodLimit === null && quota.periodRemaining === null)) return;
  const remaining = quota.periodRemaining;
  const limit = quota.periodLimit;
  $("#quotaCard").hidden = false;
  $("#quotaRemaining").textContent = remaining === null ? "—" : Number(remaining).toLocaleString();
  $("#quotaFill").style.width = limit > 0 && remaining !== null
    ? Math.max(0, Math.min(100, (remaining / limit) * 100)) + "%"
    : "0%";
  $("#quotaReset").textContent = quota.periodResetSeconds !== null
    ? "Period limit: " + (limit === null ? "—" : Number(limit).toLocaleString()) + " · Resets " + formatTime(quota.periodResetSeconds) + "."
    : "Quota values are supplied by TikWM when available.";
}

function setPreviewSource() {
  if (!state.media) return;
  const chosen = state.quality === "hd"
    ? (state.media.media.hd || state.media.media.standard)
    : (state.media.media.standard || state.media.media.hd);
  const video = $("#videoPreview");
  const cover = state.media.cover || "";
  video.poster = cover;
  if (chosen) {
    video.src = mediaProxyUrl(chosen, "preview.mp4", true);
    video.load();
    $("#videoEmpty").hidden = true;
  } else {
    video.removeAttribute("src");
    video.load();
    $("#videoEmpty").hidden = false;
  }

  const music = state.media.media.music;
  const audio = $("#audioPreview");
  if (music) {
    audio.src = mediaProxyUrl(music, "preview.mp3", true);
    audio.load();
  } else {
    audio.removeAttribute("src");
    audio.load();
  }
}

function renderMedia(data) {
  state.media = data;
  state.quality = data.media.hd ? "hd" : "standard";
  $("#creatorName").textContent = data.author.name || "TikTok creator";
  $("#creatorHandle").textContent = data.author.username ? "@" + data.author.username : "TikTok";
  $("#creatorAvatar").textContent = (data.author.name || "T").trim().charAt(0).toUpperCase();
  let avatarUrl = "";
  try {
    const parsedAvatar = new URL(data.author.avatar || "");
    if (parsedAvatar.protocol === "https:") avatarUrl = parsedAvatar.href.replace(/["\\\\\n\r]/g, "");
  } catch {}
  if (avatarUrl) {
    $("#creatorAvatar").style.backgroundImage = 'url("' + avatarUrl + '")';
    $("#creatorAvatar").classList.add("has-avatar");
  } else {
    $("#creatorAvatar").style.backgroundImage = "";
    $("#creatorAvatar").classList.remove("has-avatar");
  }
  $("#clipCaption").textContent = data.title || "No caption provided.";
  $("#clipId").textContent = data.id ? "ID " + data.id : "ID —";
  $("#durationLabel").textContent = formatDuration(data.duration);
  $("#musicTitle").textContent = data.musicInfo?.title || "Original sound";
  $("#musicAuthor").textContent = data.musicInfo?.author || "From this video";

  $("#hdQuality").disabled = !data.media.hd;
  $("#standardQuality").disabled = !data.media.standard;
  $("#standardQuality").classList.toggle("selected", state.quality === "standard");
  $("#hdQuality").classList.toggle("selected", state.quality === "hd");

  $("#musicOptions").querySelector(".audio-summary small").textContent = data.media.music
    ? "Audio track is available"
    : "This video has no separate audio URL";
  $("#audioWrap").hidden = state.tab !== "music";
  $("#videoWrap").hidden = state.tab === "music";
  $("#audioPreview").hidden = !data.media.music;
  $("#musicOptions").classList.toggle("has-no-audio", !data.media.music);

  setPreviewSource();
  resultSection.hidden = false;
  state.completed = { video: false, music: false };
  updateDownloadLabel();
  updateFilenamePreview();
  resultSection.scrollIntoView({ behavior: "smooth", block: "start" });
}

function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll(".mode-tab").forEach((button) => {
    const active = button.dataset.tab === tab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  $("#videoOptions").hidden = tab !== "video";
  $("#musicOptions").hidden = tab !== "music";
  $("#videoWrap").hidden = tab !== "video";
  $("#audioWrap").hidden = tab !== "music";
  $("#videoPreview").pause();
  $("#audioPreview").pause();
  updateFilenamePreview();
  updateDownloadLabel();
  if (tab === "music" && state.media) $("#audioPreview").load();
}

function updateFilenamePreview() {
  const ext = state.tab === "music" ? "mp3" : "mp4";
  $("#filenamePreview").textContent = "Tiktok_downloader_•••••." + ext;
}

function randomFilename(ext) {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  const number = 10000 + (values[0] % 90000);
  return "Tiktok_downloader_" + number + "." + ext;
}

function updateDownloadLabel() {
  const done = state.completed[state.tab];
  const text = state.tab === "video" ? "Download video" : "Download music";
  downloadButton.querySelector("span").textContent = done ? "Download again" : text;
  downloadButton.disabled = state.tab === "music" && !state.media?.media.music;
}

async function analyze(url) {
  setProgress({
    title: "Analyzing the link",
    stage: "Validating TikTok URL",
    detail: "Checking the link, then requesting video metadata from TikWM.",
    percent: null,
    stageKey: "analysis"
  });

  const response = await fetch("/api/resolve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, hd: true })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) {
    const error = new Error(result.error || "Video could not be analyzed.");
    error.code = result.code;
    error.quota = result.quota;
    throw error;
  }

  showQuota(result.quota);
  setApiStatus("API connected", true);
  setProgress({
    title: "Analysis complete",
    stage: "Video details received",
    detail: result.processedTime ? "TikWM response: " + result.processedTime.toFixed(2) + " seconds." : "Media metadata received.",
    percent: 100,
    stageKey: "analysis"
  });
  renderMedia(result.data);
}

async function fetchBlobWithProgress(url, onProgress) {
  const response = await fetch(url, { method: "GET", cache: "no-store" });
  if (!response.ok) {
    let message = "Media transfer failed (" + response.status + ").";
    try {
      const body = await response.json();
      if (body.error) message = body.error;
    } catch {}
    throw new Error(message);
  }

  const total = Number(response.headers.get("content-length")) || null;
  const type = response.headers.get("content-type") || "application/octet-stream";
  if (!response.body) {
    const blob = await response.blob();
    onProgress(total ? 100 : null, blob.size, total);
    return blob;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    onProgress(total && total > 0 ? (received / total) * 100 : null, received, total);
  }
  onProgress(100, received, total || received);
  return new Blob(chunks, { type });
}

function saveBlob(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

async function loadFFmpeg() {
  if (state.ffmpeg) return state.ffmpeg;
  if (state.ffmpegLoading) return state.ffmpegLoading;

  state.ffmpegLoading = (async () => {
    setProgress({
      title: "Loading media engine",
      stage: "Loading FFmpeg WebAssembly",
      detail: "First use downloads the browser encoder (about 31 MB). This is a real one-time engine load.",
      percent: null,
      stageKey: "process"
    });
    const ffmpeg = new FFmpeg();
    ffmpeg.on("log", ({ message }) => {
      if (message && /error/i.test(message)) console.warn("[FFmpeg]", message);
    });
    state.ffmpeg = ffmpeg;

    const base = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd";
    const coreURL = await toBlobURL(base + "/ffmpeg-core.js", "text/javascript");
    const wasmURL = await toBlobURL(base + "/ffmpeg-core.wasm", "application/wasm");
    await ffmpeg.load({ coreURL, wasmURL });
    return ffmpeg;
  })();

  try {
    return await state.ffmpegLoading;
  } catch (error) {
    state.ffmpeg = null;
    throw new Error("Media engine gagal dimuat. Periksa koneksi lalu coba lagi. " + (error?.message || ""));
  } finally {
    state.ffmpegLoading = null;
  }
}

async function encodeVideo(inputBlob, filename) {
  const ffmpeg = await loadFFmpeg();
  const inputName = "input-source.mp4";
  const outputName = "output-video.mp4";
  const quality = Number($("#videoQuality").value);
  const crf = Math.round(18 + (10 - quality) * 3.3);
  const audioBitrate = Math.round(24 + quality * 16);

  setProgress({
    title: "Processing video",
    stage: "Encoding frames and audio",
    detail: "The browser encoder is re-encoding this file on your device.",
    percent: null,
    stageKey: "process"
  });

  await ffmpeg.writeFile(inputName, new Uint8Array(await inputBlob.arrayBuffer()));
  const args = ["-i", inputName, "-c:v", "libx264", "-preset", "ultrafast", "-crf", String(crf), "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
  if ($("#muteVideo").checked) {
    args.push("-an");
  } else {
    args.push("-c:a", "aac", "-b:a", audioBitrate + "k");
  }
  args.push(outputName);

  const onProgress = ({ progress }) => {
    if (Number.isFinite(progress)) {
      setProgress({
        title: "Processing video",
        stage: "Encoding frames and audio",
        detail: "FFmpeg encoder progress.",
        percent: Math.max(0, Math.min(100, progress * 100)),
        stageKey: "process"
      });
    }
  };
  ffmpeg.on("progress", onProgress);
  try {
    await ffmpeg.exec(args);
  } finally {
    if (typeof ffmpeg.off === "function") ffmpeg.off("progress", onProgress);
  }

  const output = await ffmpeg.readFile(outputName);
  await ffmpeg.deleteFile(inputName).catch(() => {});
  await ffmpeg.deleteFile(outputName).catch(() => {});
  return new Blob([output], { type: "video/mp4" });
}

async function encodeMusic(inputBlob) {
  const ffmpeg = await loadFFmpeg();
  const inputName = "input-audio";
  const outputName = "output-audio.mp3";
  const bitrate = $("#audioBitrate").value;

  setProgress({
    title: "Processing audio",
    stage: "Encoding MP3",
    detail: "Audio is being re-encoded locally in your browser.",
    percent: null,
    stageKey: "process"
  });

  await ffmpeg.writeFile(inputName, new Uint8Array(await inputBlob.arrayBuffer()));
  const args = ["-i", inputName, "-vn", "-c:a", "libmp3lame", "-b:a", bitrate + "k", outputName];
  const onProgress = ({ progress }) => {
    if (Number.isFinite(progress)) {
      setProgress({
        title: "Processing audio",
        stage: "Encoding MP3",
        detail: "FFmpeg encoder progress.",
        percent: Math.max(0, Math.min(100, progress * 100)),
        stageKey: "process"
      });
    }
  };
  ffmpeg.on("progress", onProgress);
  try {
    await ffmpeg.exec(args);
  } finally {
    if (typeof ffmpeg.off === "function") ffmpeg.off("progress", onProgress);
  }

  const output = await ffmpeg.readFile(outputName);
  await ffmpeg.deleteFile(inputName).catch(() => {});
  await ffmpeg.deleteFile(outputName).catch(() => {});
  return new Blob([output], { type: "audio/mpeg" });
}

function selectedVideoUrl() {
  const media = state.media?.media;
  if (!media) return null;
  return state.quality === "hd" ? (media.hd || media.standard) : (media.standard || media.hd);
}

async function downloadCurrent() {
  if (!state.media) return;
  if (!$("#rightsConsent").checked) {
    showNotice("Please confirm that you own this content or have permission to download it.", "error");
    return;
  }

  const isMusic = state.tab === "music";
  const remoteUrl = isMusic ? state.media.media.music : selectedVideoUrl();
  if (!remoteUrl) {
    showNotice(isMusic ? "No separate audio track was returned for this video." : "No downloadable video source is available.", "error");
    return;
  }

  const ext = isMusic ? "mp3" : "mp4";
  const filename = randomFilename(ext);
  setBusy(downloadButton, true, "Preparing download…");
  showNotice("Preparing " + filename + ".", "info");

  try {
    const sourceUrl = mediaProxyUrl(remoteUrl, filename, false);
    setProgress({
      title: "Downloading source media",
      stage: "Receiving media bytes",
      detail: "The progress value follows bytes received from the CDN.",
      percent: 0,
      stageKey: "transfer"
    });

    const sourceBlob = await fetchBlobWithProgress(sourceUrl, (percent, received, total) => {
      setProgress({
        title: "Downloading source media",
        stage: "Receiving media bytes",
        detail: formatBytes(received) + (total ? " of " + formatBytes(total) : " received · size not supplied by CDN"),
        percent,
        stageKey: "transfer"
      });
    });

    let outputBlob = sourceBlob;
    const needsVideoProcessing = !isMusic && ($("#compressVideo").checked || $("#muteVideo").checked);
    const needsAudioProcessing = isMusic && $("#compressAudio").checked;

    if (needsVideoProcessing) outputBlob = await encodeVideo(sourceBlob, filename);
    if (needsAudioProcessing) outputBlob = await encodeMusic(sourceBlob);

    setProgress({
      title: "Export ready",
      stage: "Preparing file on this device",
      detail: formatBytes(outputBlob.size) + " ready to save.",
      percent: 100,
      stageKey: "export"
    });
    saveBlob(outputBlob, filename);
    state.completed[state.tab] = true;
    updateDownloadLabel();
    showNotice("Download started: " + filename, "success");
  } catch (error) {
    console.error(error);
    showNotice(error?.message || "Download failed. Please try again.", "error");
    setProgress({
      title: "Download could not finish",
      stage: "A real processing step failed",
      detail: error?.message || "Unknown error",
      percent: null,
      stageKey: "export"
    });
  } finally {
    setBusy(downloadButton, false);
    downloadButton.querySelector("span").textContent = state.completed[state.tab] ? "Download again" : (state.tab === "video" ? "Download video" : "Download music");
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = urlInput.value.trim();
  if (!validTikTokUrl(url)) {
    showNotice("That URL does not look like a supported TikTok link.", "error");
    urlInput.focus();
    return;
  }
  if (!$("#rightsConsent").checked) {
    showNotice("Confirm that you own the media or have permission before continuing.", "error");
    $("#rightsConsent").focus();
    return;
  }

  setBusy(analyzeButton, true, "Analyzing…");
  setApiStatus("Connecting…", false);
  resultSection.hidden = true;
  try {
    await analyze(url);
    showNotice("Video details loaded. Review the preview and choose your export.", "success");
  } catch (error) {
    setApiStatus("API unavailable", false);
    showQuota(error.quota);
    showNotice(error.message || "Analysis failed. Try again later.", "error");
    setProgress({
      title: "Analysis stopped",
      stage: "Provider response",
      detail: error.message || "The API request did not finish.",
      percent: null,
      stageKey: "analysis"
    });
  } finally {
    setBusy(analyzeButton, false);
    analyzeButton.querySelector("span").textContent = "Analyze link";
  }
});

document.querySelectorAll(".mode-tab").forEach(button => button.addEventListener("click", () => setTab(button.dataset.tab)));

document.querySelectorAll(".quality-card").forEach(button => button.addEventListener("click", () => {
  if (!state.media || button.disabled) return;
  state.quality = button.dataset.quality;
  document.querySelectorAll(".quality-card").forEach(item => item.classList.toggle("selected", item === button));
  state.completed.video = false;
  setPreviewSource();
  updateDownloadLabel();
}));

$("#compressVideo").addEventListener("change", () => {
  $("#compressionControl").hidden = !$("#compressVideo").checked;
  state.completed.video = false;
  updateDownloadLabel();
});
$("#muteVideo").addEventListener("change", () => {
  state.completed.video = false;
  updateDownloadLabel();
});
$("#compressAudio").addEventListener("change", () => {
  $("#audioBitrateControl").hidden = !$("#compressAudio").checked;
  state.completed.music = false;
  updateDownloadLabel();
});
$("#audioBitrate").addEventListener("change", () => {
  state.completed.music = false;
  updateDownloadLabel();
});
$("#videoQuality").addEventListener("input", (event) => {
  const value = Number(event.target.value);
  const label = value <= 3 ? "Very low" : value <= 6 ? "Burik / compact" : value <= 8 ? "Balanced" : "Clear";
  $("#videoQualityLabel").textContent = label + " · " + value + "/10";
  state.completed.video = false;
  updateDownloadLabel();
});
downloadButton.addEventListener("click", downloadCurrent);

urlInput.addEventListener("input", () => {
  $("#clearUrl").hidden = !urlInput.value;
});
$("#clearUrl").addEventListener("click", () => {
  urlInput.value = "";
  $("#clearUrl").hidden = true;
  urlInput.focus();
});

window.addEventListener("beforeunload", () => {
  if (state.currentBlobUrl) URL.revokeObjectURL(state.currentBlobUrl);
});

setApiStatus("API waiting", false);
updateFilenamePreview();