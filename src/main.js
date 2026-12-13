import { FFmpeg } from "@ffmpeg/ffmpeg";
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
  noticeTimer: null,
  photoItems: [],
  photoSelection: new Set(),
  previewToken: 0,
  terminal: {
    visible: false,
    userHidden: false,
    expanded: false,
    operation: null,
    warningCount: 0,
    hideTimer: null
  }
};

const form = $("#analyzeForm");
const urlInput = $("#tiktokUrl");
const analyzeButton = $("#analyzeButton");
const resultSection = $("#resultSection");
const progressSection = $("#progressSection");
const notice = $("#notice");
const downloadButton = $("#downloadButton");

const terminalElements = {
  shell: $("#terminalShell"),
  body: $("#terminalBody"),
  toggle: $("#terminalToggle"),
  expand: $("#terminalExpand"),
  clear: $("#terminalClear"),
  log: $("#terminalLog"),
  empty: $("#terminalEmpty"),
  status: $("#terminalStatus"),
  operation: $("#terminalOperation"),
  count: $("#terminalCount"),
  progressWrap: $("#terminalProgressWrap"),
  progressLabel: $("#terminalProgressLabel"),
  progressValue: $("#terminalProgressValue"),
  progressFill: $("#terminalProgressFill"),
  announcement: $("#terminalAnnouncement")
};

try {
  state.terminal.userHidden = localStorage.getItem("tikdown:terminal-visibility") === "hidden";
} catch {}

function setTerminalStatus(status, label) {
  terminalElements.status.dataset.state = status;
  terminalElements.shell.dataset.state = status;
  terminalElements.status.textContent = label || ({
    ready: "STANDBY",
    running: "RUNNING",
    success: "COMPLETED",
    warning: "WARNING",
    error: "ERROR"
  }[status] || "STANDBY");
}

function setTerminalVisible(visible, manual = false) {
  state.terminal.visible = Boolean(visible);
  if (manual) {
    state.terminal.userHidden = !visible;
    try {
      localStorage.setItem("tikdown:terminal-visibility", visible ? "shown" : "hidden");
    } catch {}
  }

  terminalElements.toggle.setAttribute("aria-expanded", String(Boolean(visible)));
  terminalElements.toggle.textContent = visible ? "Hide console" : "Show console";
  terminalElements.shell.classList.toggle("is-open", Boolean(visible));

  if (visible) {
    clearTimeout(state.terminal.hideTimer);
    terminalElements.body.hidden = false;
    terminalElements.body.inert = false;
    requestAnimationFrame(() => terminalElements.body.classList.add("is-open"));
  } else {
    terminalElements.body.classList.remove("is-open");
    terminalElements.body.inert = true;
    clearTimeout(state.terminal.hideTimer);
    state.terminal.hideTimer = setTimeout(() => {
      if (!state.terminal.visible) terminalElements.body.hidden = true;
    }, 320);
  }
}

function terminalSafeMessage(value) {
  return String(value ?? "")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[external URL redacted]")
    .replace(/(x-tikwmapi-key|authorization|cookie|set-cookie|api[_ -]?key|access[_ -]?token|secret)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 320);
}

function logTerminal(message, level = "info") {
  if (!terminalElements.log) return;
  const safeMessage = terminalSafeMessage(message);
  if (!safeMessage) return;

  const log = terminalElements.log;
  const wasNearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 44;
  const line = document.createElement("div");
  line.className = "terminal-line terminal-line--" + level;

  const time = document.createElement("time");
  time.className = "terminal-time";
  time.dateTime = new Date().toISOString();
  time.textContent = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });

  const badge = document.createElement("span");
  badge.className = "terminal-level";
  badge.textContent = ({ info: "INFO", success: "OK", warning: "WARN", error: "ERR" }[level] || "INFO");

  const content = document.createElement("span");
  content.className = "terminal-message";
  content.textContent = safeMessage;
  line.append(time, badge, content);
  log.append(line);
  terminalElements.empty.hidden = true;

  while (log.querySelectorAll(".terminal-line").length > 120) {
    log.querySelector(".terminal-line")?.remove();
  }

  const count = log.querySelectorAll(".terminal-line").length;
  terminalElements.count.textContent = count + (count === 1 ? " EVENT" : " EVENTS");
  if (wasNearBottom) log.scrollTop = log.scrollHeight;

  if (level === "warning") {
    state.terminal.warningCount += 1;
    if (terminalElements.status.dataset.state !== "error") setTerminalStatus("warning");
    terminalElements.announcement.textContent = "Warning: " + safeMessage;
  } else if (level === "error") {
    setTerminalStatus("error");
    terminalElements.announcement.textContent = "Error: " + safeMessage;
  }
}

function beginTerminalOperation(name) {
  state.terminal.operation = name;
  state.terminal.warningCount = 0;
  terminalElements.progressWrap.hidden = true;
  terminalElements.progressFill.classList.remove("is-indeterminate");
  terminalElements.progressFill.style.width = "0%";
  terminalElements.operation.textContent = name;
  setTerminalStatus("running");
  if (!state.terminal.userHidden) setTerminalVisible(true);
  logTerminal(name + " started", "info");
}

function finishTerminalOperation(message) {
  const hadWarnings = state.terminal.warningCount > 0;
  logTerminal(message, hadWarnings ? "warning" : "success");
  setTerminalStatus(hadWarnings ? "warning" : "success");
  terminalElements.operation.textContent = hadWarnings ? "COMPLETED WITH NOTES" : "COMPLETED";
  state.terminal.operation = null;
}

function failTerminalOperation(error) {
  const message = error?.message || String(error || "Unknown error");
  logTerminal("Operation stopped: " + message, "error");
  setTerminalStatus("error");
  terminalElements.operation.textContent = "STOPPED";
  state.terminal.operation = null;
}

function updateTerminalProgress(label, percent, received = null, total = null) {
  terminalElements.progressWrap.hidden = false;
  terminalElements.progressLabel.textContent = label;
  if (Number.isFinite(percent)) {
    const value = Math.max(0, Math.min(100, percent));
    terminalElements.progressFill.classList.remove("is-indeterminate");
    terminalElements.progressFill.style.width = value.toFixed(1) + "%";
    terminalElements.progressValue.textContent = Math.round(value) + "%";
  } else {
    terminalElements.progressFill.classList.add("is-indeterminate");
    terminalElements.progressFill.style.width = "34%";
    terminalElements.progressValue.textContent = received !== null
      ? formatBytes(received) + " received"
      : "Receiving";
  }
  if (received !== null && total) {
    terminalElements.progressValue.textContent = Number.isFinite(percent)
      ? Math.round(percent) + "% · " + formatBytes(received) + " / " + formatBytes(total)
      : formatBytes(received) + " / " + formatBytes(total);
  }
}

function createTerminalTransferReporter(label) {
  let lastMilestone = 0;
  let lastUnknownLogAt = 0;
  let lastUnknownBytes = 0;
  return (percent, received, total) => {
    updateTerminalProgress(label, percent, received, total);
    if (Number.isFinite(percent)) {
      const milestone = Math.min(100, Math.floor(percent / 25) * 25);
      if (milestone >= 25 && milestone > lastMilestone) {
        lastMilestone = milestone;
        const detail = total ? formatBytes(received) + " / " + formatBytes(total) : formatBytes(received) + " received";
        logTerminal(label + " · " + milestone + "% · " + detail, milestone === 100 ? "success" : "info");
      }
    } else {
      const now = Date.now();
      if (received - lastUnknownBytes >= 1024 * 1024 || now - lastUnknownLogAt >= 2200) {
        lastUnknownBytes = received;
        lastUnknownLogAt = now;
        logTerminal(label + " · " + formatBytes(received) + " received (total size not supplied)", "info");
      }
    }
  };
}

function clearTerminalLog() {
  terminalElements.log.replaceChildren();
  terminalElements.empty.hidden = false;
  terminalElements.count.textContent = "0 EVENTS";
  terminalElements.announcement.textContent = "";
}

terminalElements.toggle.addEventListener("click", () => {
  setTerminalVisible(!state.terminal.visible, true);
});
terminalElements.expand.addEventListener("click", () => {
  state.terminal.expanded = !state.terminal.expanded;
  terminalElements.body.classList.toggle("is-expanded", state.terminal.expanded);
  terminalElements.expand.textContent = state.terminal.expanded ? "Collapse" : "Expand";
});
terminalElements.clear.addEventListener("click", clearTerminalLog);
setTerminalStatus("ready");
logTerminal("Activity console initialized · waiting for an operation", "info");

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

function formatLocalClock(timestamp) {
  if (!Number.isFinite(Number(timestamp))) return "soon";
  return new Date(Number(timestamp)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function showUpdateAnnouncementOnce() {
  const toast = $("#updateToast");
  if (!toast) return;
  const noticeKey = "tikdown:update-notice:2026-12-12:v1";
  try {
    if (localStorage.getItem(noticeKey)) return;
    localStorage.setItem(noticeKey, "shown");
    toast.hidden = false;
    requestAnimationFrame(() => toast.classList.add("is-visible"));
    setTimeout(() => {
      toast.classList.remove("is-visible");
      setTimeout(() => { toast.hidden = true; }, 250);
    }, 1750);
  } catch {
    // If browser storage is unavailable, do not repeatedly interrupt the visitor.
  }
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
  const token = ++state.previewToken;
  video.poster = cover;

  const rejectCurrentSource = () => {
    if (token !== state.previewToken) return;
    logTerminal("Preview source could not be decoded by the browser.", "warning");

    const hdWasSelected = state.quality === "hd" && Boolean(state.media?.media.hd);
    const standard = state.media?.media.standard;
    if (hdWasSelected && standard && standard !== chosen) {
      // Do not keep presenting an audio-only or undecodable HD URL as a video.
      state.media.media.hd = null;
      state.quality = "standard";
      $("#hdQuality").disabled = true;
      $("#hdQuality").classList.remove("selected");
      $("#standardQuality").classList.add("selected");
      setPreviewSource();
      updateDownloadLabel();
      showNotice("The HD source did not provide a playable video track. Switched to the Standard video preview.", "info");
      return;
    }

    video.pause();
    video.removeAttribute("src");
    video.load();
    $("#videoEmpty").textContent = "This source did not provide a playable video. Try another TikTok link.";
    $("#videoEmpty").hidden = false;
    showNotice("TikTok did not return a playable video stream for this source.", "error");
  };

  video.onloadedmetadata = () => {
    if (token !== state.previewToken) return;
    if (!(video.videoWidth > 0 && video.videoHeight > 0)) {
      rejectCurrentSource();
      return;
    }
    $("#videoEmpty").hidden = true;
    logTerminal("Preview metadata loaded · " + video.videoWidth + "×" + video.videoHeight, "success");
  };
  video.onerror = rejectCurrentSource;

  if (chosen) {
    video.removeAttribute("aria-label");
    $("#videoEmpty").textContent = "Video preview unavailable";
    video.src = mediaProxyUrl(chosen, "preview.mp4", true);
    video.load();
    $("#videoEmpty").hidden = true;
  } else {
    video.removeAttribute("src");
    video.load();
    $("#videoEmpty").textContent = state.media.images?.length
      ? "Photo carousel detected — choose slides below."
      : "Video preview unavailable";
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

function renderPhotoGallery(data) {
  const section = $("#photoSection");
  const grid = $("#photoGrid");
  const images = Array.isArray(data.images) ? data.images : [];
  state.photoItems = images.map((url, index) => {
    const live = (data.livePhotos || []).find(item => item.imageUrl === url) || (data.livePhotos || [])[index] || null;
    return { url, index, motionUrl: live?.videoUrl || null };
  });
  state.photoSelection = new Set(state.photoItems.map(item => item.index));
  grid.replaceChildren();
  section.hidden = state.photoItems.length === 0;
  if (!state.photoItems.length) return;

  $("#photoTotal").textContent = state.photoItems.length + (state.photoItems.length === 1 ? " PHOTO" : " PHOTOS");
  $("#livePhotoNote").hidden = !state.photoItems.some(item => item.motionUrl);

  for (const item of state.photoItems) {
    const tile = document.createElement("label");
    tile.className = "photo-tile is-selected";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = true;
    checkbox.setAttribute("aria-label", "Select slide " + (item.index + 1));
    const image = document.createElement("img");
    image.src = mediaProxyUrl(item.url, "slide_" + (item.index + 1) + ".jpg", true);
    image.alt = "TikTok photo slide " + (item.index + 1);
    image.loading = "lazy";
    image.decoding = "async";
    image.addEventListener("error", () => image.classList.add("image-error"), { once: true });
    const meta = document.createElement("div");
    meta.className = "photo-tile-meta";
    const number = document.createElement("span");
    number.textContent = "SLIDE " + String(item.index + 1).padStart(2, "0");
    const kind = document.createElement("span");
    kind.textContent = item.motionUrl ? "PHOTO + MOTION" : "PHOTO";
    meta.append(number, kind);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) state.photoSelection.add(item.index);
      else state.photoSelection.delete(item.index);
      tile.classList.toggle("is-selected", checkbox.checked);
      updatePhotoSelectionUI();
    });
    tile.append(checkbox, image, meta);
    if (item.motionUrl) {
      const live = document.createElement("span");
      live.className = "live-chip";
      live.textContent = "MOTION";
      tile.append(live);
    }
    grid.append(tile);
  }
  updatePhotoSelectionUI();
}

function updatePhotoSelectionUI() {
  const selected = state.photoSelection.size;
  const total = state.photoItems.length;
  $("#photoSelectedCount").textContent = selected.toLocaleString();
  $("#downloadSelectedPhotos").disabled = selected === 0;
  $("#downloadSelectedPhotos").querySelector("span").textContent =
    selected > 1 ? "Download " + selected + " selected" : "Download selected";
  $("#photoDownloadHint").textContent = selected
    ? selected + " of " + total + " slides selected · " + (selected === 1 ? "single file" : "ZIP archive")
    : "Select at least one slide to continue.";
  $("#selectAllPhotos").textContent = selected === total ? "All selected" : "Select all";
  $("#selectAllPhotos").disabled = selected === total;
  $("#clearPhotoSelection").disabled = selected === 0;
  $("#photoGrid").querySelectorAll(".photo-tile").forEach((tile, index) => {
    const checked = state.photoSelection.has(index);
    const checkbox = tile.querySelector("input");
    checkbox.checked = checked;
    tile.classList.toggle("is-selected", checked);
  });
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
  renderPhotoGallery(data);
  const hasVideo = Boolean(data.media.standard || data.media.hd || data.media.watermarked);
  const hasPlayableContent = hasVideo || Boolean(data.media.music);
  $("#previewCard").hidden = !hasPlayableContent;
  $("#exportCard").hidden = !hasPlayableContent;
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
    detail: "Checking the link, then requesting media metadata from TikWM.",
    percent: null,
    stageKey: "analysis"
  });

  logTerminal("Dispatching analysis request to /api/resolve", "info");
  const response = await fetch("/api/resolve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, hd: true, rightsConsent: $("#rightsConsent").checked })
  });
  logTerminal("Resolver responded · HTTP " + response.status, response.ok ? "info" : "warning");
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) {
    const error = new Error(result.error || "Video could not be analyzed.");
    error.code = result.code;
    error.quota = result.quota;
    error.limit = result.limit;
    error.retryAt = result.retryAt;
    throw error;
  }

  showQuota(result.quota);
  logTerminal("TikTok media metadata parsed successfully", "success");
  const availableMedia = result.data.media || {};
  logTerminal("Standard video source: " + (availableMedia.standard ? "available" : "not supplied"), availableMedia.standard ? "success" : "warning");
  logTerminal("HD video source: " + (availableMedia.hd ? "available" : "not supplied"), availableMedia.hd ? "success" : "warning");
  if (availableMedia.music) logTerminal("Separate audio source: available", "success");
  if (Array.isArray(result.data.images) && result.data.images.length) logTerminal("Photo slides detected · " + result.data.images.length + " item(s)", "success");
  setApiStatus("API connected", true);
  setProgress({
    title: "Analysis complete",
    stage: "Media details received",
    detail: result.data.images?.length
      ? result.data.images.length + " photo slides received." + (result.processedTime ? " TikWM: " + result.processedTime.toFixed(2) + "s." : "")
      : (result.processedTime ? "TikWM response: " + result.processedTime.toFixed(2) + " seconds." : "Media metadata received."),
    percent: 100,
    stageKey: "analysis"
  });
  renderMedia(result.data);
}

async function fetchBlobWithProgress(url, onProgress) {
  const response = await fetch(url, { method: "GET", cache: "no-store" });
  logTerminal("Media endpoint response · HTTP " + response.status, response.ok ? "info" : "warning");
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


async function hasPlayableVideoTrack(blob, timeoutMs = 15000) {
  if (!(blob instanceof Blob) || !blob.size) return false;

  const objectUrl = URL.createObjectURL(blob);
  const probe = document.createElement("video");
  probe.preload = "metadata";
  probe.muted = true;
  probe.playsInline = true;

  try {
    return await new Promise((resolve) => {
      let settled = false;
      const finish = (valid) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        probe.onloadedmetadata = null;
        probe.onerror = null;
        probe.pause();
        probe.removeAttribute("src");
        probe.load();
        URL.revokeObjectURL(objectUrl);
        resolve(Boolean(valid));
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      probe.onloadedmetadata = () => finish(probe.videoWidth > 0 && probe.videoHeight > 0);
      probe.onerror = () => finish(false);
      probe.src = objectUrl;
      probe.load();
    });
  } catch {
    URL.revokeObjectURL(objectUrl);
    return false;
  }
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

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  let centralSize = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = file.data;
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(12, 0x0021, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, name.length, true);
    localView.setUint16(28, 0, true);
    local.set(name, 30);
    localParts.push(local, data);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(14, 0x0021, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centralParts.push(central);
    offset += local.length + data.length;
    centralSize += central.length;
  }

  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
}

function photoExtension(blob, remoteUrl) {
  const mime = (blob.type || "").toLowerCase();
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("heic")) return "heic";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  try {
    const path = new URL(remoteUrl).pathname.toLowerCase();
    const match = path.match(/\.(jpg|jpeg|png|webp|gif|heic)$/);
    if (match) return match[1] === "jpeg" ? "jpg" : match[1];
  } catch {}
  return "jpg";
}

async function downloadSelectedPhotos() {
  if (!state.media || !state.photoSelection.size) return;
  if (!$("#rightsConsent").checked) {
    showNotice("Please confirm that you own this content or have permission to download it.", "error");
    $("#rightsConsent").focus();
    return;
  }

  const selected = state.photoItems.filter(item => state.photoSelection.has(item.index));
  const button = $("#downloadSelectedPhotos");
  button.disabled = true;
  button.classList.add("is-loading");
  button.querySelector("span").textContent = "Preparing files…";
  const files = [];
  const safeId = String(state.media.id || "carousel").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "carousel";
  const totalTasks = selected.reduce((sum, item) => sum + 1 + (item.motionUrl ? 1 : 0), 0);
  let completedTasks = 0;
  beginTerminalOperation("PHOTO EXPORT");
  logTerminal("Selected " + selected.length + " photo slide(s)", "info");
  let totalBytes = 0;
  const maxExportBytes = 120 * 1024 * 1024;

  try {
    setProgress({
      title: "Preparing selected slides",
      stage: "Downloading selected media",
      detail: "Files are fetched one at a time to limit memory and network spikes.",
      percent: 0,
      stageKey: "transfer"
    });

    for (const item of selected) {
      const slide = String(item.index + 1).padStart(2, "0");
      logTerminal("Requesting photo slide " + (item.index + 1), "info");
      const imageReporter = createTerminalTransferReporter("Slide " + (item.index + 1) + " transfer");
      const imageBlob = await fetchBlobWithProgress(
        mediaProxyUrl(item.url, safeId + "_slide_" + slide, false),
        (percent, received, total) => {
          imageReporter(percent, received, total);
          const taskProgress = Number.isFinite(percent) ? percent : 0;
          const overall = ((completedTasks + taskProgress / 100) / totalTasks) * 100;
          setProgress({
            title: "Preparing selected slides",
            stage: "Downloading slide " + (item.index + 1),
            detail: formatBytes(received) + (total ? " of " + formatBytes(total) : " received"),
            percent: overall,
            stageKey: "transfer"
          });
        }
      );
      totalBytes += imageBlob.size;
      if (totalBytes > maxExportBytes) {
        throw new Error("Selected media exceeds 120 MB. Clear a few slides and try a smaller selection for reliable mobile export.");
      }
      const imageExt = photoExtension(imageBlob, item.url);
      files.push({
        name: safeId + "_slide_" + slide + "." + imageExt,
        data: new Uint8Array(await imageBlob.arrayBuffer())
      });
      completedTasks++;

      if (item.motionUrl) {
        logTerminal("Requesting motion clip for slide " + (item.index + 1), "info");
        const motionReporter = createTerminalTransferReporter("Slide " + (item.index + 1) + " motion transfer");
        const motionBlob = await fetchBlobWithProgress(
          mediaProxyUrl(item.motionUrl, safeId + "_slide_" + slide + "_motion.mp4", false),
          (percent, received, total) => {
            motionReporter(percent, received, total);
            const taskProgress = Number.isFinite(percent) ? percent : 0;
            const overall = ((completedTasks + taskProgress / 100) / totalTasks) * 100;
            setProgress({
              title: "Preparing selected slides",
              stage: "Downloading motion for slide " + (item.index + 1),
              detail: formatBytes(received) + (total ? " of " + formatBytes(total) : " received"),
              percent: overall,
              stageKey: "transfer"
            });
          }
        );
        totalBytes += motionBlob.size;
        if (totalBytes > maxExportBytes) {
          throw new Error("Selected media exceeds 120 MB. Clear a few slides and try a smaller selection for reliable mobile export.");
        }
        files.push({
          name: safeId + "_slide_" + slide + "_motion.mp4",
          data: new Uint8Array(await motionBlob.arrayBuffer())
        });
        completedTasks++;
      }
    }

    if (files.length === 1) {
      const single = files[0];
      saveBlob(new Blob([single.data]), single.name);
      showNotice("Download started: " + single.name, "success");
    } else {
      setProgress({
        title: "Creating your ZIP",
        stage: "Packaging selected slides",
        detail: files.length + " files are being packed locally on this device.",
        percent: 100,
        stageKey: "export"
      });
      const archive = buildZip(files);
      const filename = "TIKDOWN_" + safeId + "_selected_slides.zip";
      saveBlob(archive, filename);
      showNotice("ZIP download started with " + files.length + " files.", "success");
    }
    setProgress({
      title: "Export ready",
      stage: "Files are ready to save",
      detail: files.length + " file(s) prepared on this device.",
      percent: 100,
      stageKey: "export"
    });
    logTerminal("Prepared " + files.length + " export file(s) · " + formatBytes(totalBytes), "success");
    logTerminal("Browser download handoff triggered", "success");
    finishTerminalOperation("Photo export finished");
  } catch (error) {
    console.error(error);
    failTerminalOperation(error);
    showNotice(error?.message || "Could not download the selected slides.", "error");
    setProgress({
      title: "Photo export could not finish",
      stage: "A media transfer failed",
      detail: error?.message || "Unknown error",
      percent: null,
      stageKey: "export"
    });
  } finally {
    button.disabled = state.photoSelection.size === 0;
    button.classList.remove("is-loading");
    updatePhotoSelectionUI();
  }
}

async function loadFFmpeg() {
  if (state.ffmpeg) return state.ffmpeg;
  if (state.ffmpegLoading) return state.ffmpegLoading;

  state.ffmpegLoading = (async () => {
    logTerminal("Loading FFmpeg WebAssembly engine", "info");
    setProgress({
      title: "Loading media engine",
      stage: "Loading FFmpeg WebAssembly",
      detail: "Downloading the browser encoder. First use may take a little longer on mobile data.",
      percent: null,
      stageKey: "process"
    });

    // This app is built with Vite. ffmpeg.wasm specifically recommends the
    // ESM core build for Vite instead of the UMD build.
    const sources = [
      "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm",
      "https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm"
    ];
    const errors = [];

    async function fetchAsBlobURL(url, mimeType) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 90_000);
      try {
        const response = await fetch(url, {
          mode: "cors",
          cache: "force-cache",
          signal: controller.signal
        });
        if (!response.ok) {
          throw new Error("HTTP " + response.status + " while fetching " + url);
        }
        const bytes = await response.arrayBuffer();
        if (!bytes.byteLength) {
          throw new Error("Empty response while fetching " + url);
        }
        return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
      } finally {
        clearTimeout(timeout);
      }
    }

    for (const base of sources) {
      logTerminal("Trying FFmpeg source · " + new URL(base).hostname, "info");
      const ffmpeg = new FFmpeg();
      let coreURL = null;
      let wasmURL = null;

      ffmpeg.on("log", ({ message }) => {
        if (message && /error/i.test(message)) console.warn("[FFmpeg]", message);
      });

      try {
        setProgress({
          title: "Loading media engine",
          stage: "Fetching encoder files",
          detail: "Connecting to a compatible FFmpeg ESM source.",
          percent: null,
          stageKey: "process"
        });

        [coreURL, wasmURL] = await Promise.all([
          fetchAsBlobURL(base + "/ffmpeg-core.js", "text/javascript"),
          fetchAsBlobURL(base + "/ffmpeg-core.wasm", "application/wasm")
        ]);

        await ffmpeg.load({ coreURL, wasmURL });
        state.ffmpeg = ffmpeg;
        console.info("[TIKDOWN] FFmpeg loaded from", base);
        logTerminal("FFmpeg WebAssembly engine loaded", "success");
        return ffmpeg;
      } catch (error) {
        const detail = (error?.name || "Error") + ": " + (error?.message || String(error));
        errors.push(base + " — " + detail);
        console.warn("[TIKDOWN] FFmpeg source failed:", base, error);
        logTerminal("FFmpeg source failed · trying the next configured mirror", "warning");
        try { ffmpeg.terminate(); } catch {}
      } finally {
        if (coreURL) URL.revokeObjectURL(coreURL);
        if (wasmURL) URL.revokeObjectURL(wasmURL);
      }
    }

    throw new Error(errors.join(" | ") || "No FFmpeg source could be loaded.");
  })();

  try {
    return await state.ffmpegLoading;
  } catch (error) {
    state.ffmpeg = null;
    console.error("[TIKDOWN] Media engine failed to load:", error);
    throw new Error(
      "Media engine gagal dimuat. Coba koneksi lain atau refresh halaman. Detail: " +
      (error?.message || String(error))
    );
  } finally {
    state.ffmpegLoading = null;
  }
}

async function encodeVideo(inputBlob, filename) {
  const ffmpeg = await loadFFmpeg();
  logTerminal("Video re-encoding started · H.264 output", "info");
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
  const args = ["-i", inputName, "-map", "0:v:0", "-map", "0:a?", "-c:v", "libx264", "-preset", "ultrafast", "-crf", String(crf), "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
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
      updateTerminalProgress("H.264 video encoding", progress * 100);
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
  logTerminal("Video re-encoding completed · " + formatBytes(output.length), "success");
  updateTerminalProgress("Video encoding", 100);
  return new Blob([output], { type: "video/mp4" });
}

async function encodeMusic(inputBlob) {
  const ffmpeg = await loadFFmpeg();
  logTerminal("Audio re-encoding started · MP3", "info");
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
      updateTerminalProgress("MP3 audio encoding", progress * 100);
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
  logTerminal("Audio re-encoding completed · " + formatBytes(output.length), "success");
  updateTerminalProgress("MP3 audio encoding", 100);
  return new Blob([output], { type: "audio/mpeg" });
}


async function encodeVideoCompatibility(inputBlob) {
  const ffmpeg = await loadFFmpeg();
  logTerminal("HD compatibility conversion started · H.264", "info");
  const inputName = "hd-compat-source.mp4";
  const outputName = "hd-compat-output.mp4";

  setProgress({
    title: "Making HD video compatible",
    stage: "Converting video codec",
    detail: "Converting the HD stream to H.264 MP4 for wider Android player support. The source resolution is preserved.",
    percent: null,
    stageKey: "process"
  });

  await ffmpeg.deleteFile(inputName).catch(() => {});
  await ffmpeg.deleteFile(outputName).catch(() => {});
  await ffmpeg.writeFile(inputName, new Uint8Array(await inputBlob.arrayBuffer()));

  try {
    await ffmpeg.exec([
      "-i", inputName,
      "-map", "0:v:0",
      "-map", "0:a?",
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-crf", "19",
      "-pix_fmt", "yuv420p",
      "-c:a", "aac",
      "-b:a", "160k",
      "-movflags", "+faststart",
      outputName
    ]);

    const output = await ffmpeg.readFile(outputName);
    if (!output || !output.length) {
      throw new Error("The compatibility encoder produced an empty file.");
    }
    logTerminal("HD compatibility conversion completed · " + formatBytes(output.length), "success");
    return new Blob([output], { type: "video/mp4" });
  } finally {
    await ffmpeg.deleteFile(inputName).catch(() => {});
    await ffmpeg.deleteFile(outputName).catch(() => {});
  }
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
  beginTerminalOperation(isMusic ? "MUSIC DOWNLOAD" : "VIDEO DOWNLOAD");
  logTerminal("Selected source · " + (isMusic ? "audio" : state.quality.toUpperCase() + " video"), "info");
  setBusy(downloadButton, true, "Preparing download…");
  showNotice("Preparing " + filename + ".", "info");

  try {
    let sourceUrl = mediaProxyUrl(remoteUrl, filename, false);
    setProgress({
      title: "Downloading source media",
      stage: "Receiving media bytes",
      detail: "The progress value follows bytes received from the CDN.",
      percent: 0,
      stageKey: "transfer"
    });

    const reportTerminalTransfer = createTerminalTransferReporter("Media transfer");
    const reportTransfer = (percent, received, total) => {
      reportTerminalTransfer(percent, received, total);
      setProgress({
        title: "Downloading source media",
        stage: "Receiving media bytes",
        detail: formatBytes(received) + (total ? " of " + formatBytes(total) : " received · size not supplied by CDN"),
        percent,
        stageKey: "transfer"
      });
    };
    logTerminal("Requesting selected media source through /api/media", "info");
    let sourceBlob = await fetchBlobWithProgress(sourceUrl, reportTransfer);
    logTerminal("Source bytes received · " + formatBytes(sourceBlob.size) + " · " + (sourceBlob.type || "unknown MIME type"), "success");
    let usedHdSource = !isMusic && state.quality === "hd" && Boolean(state.media.media.hd);

    // Some provider responses can mislabel the HD field or return an audio stream.
    // Never save an audio response with an .mp4 filename: retry the standard video URL.
    if (!isMusic && /^audio\//i.test(sourceBlob.type || "")) {
      const standardUrl = state.media.media.standard;
      if (state.quality === "hd" && standardUrl && standardUrl !== remoteUrl) {
        logTerminal("HD endpoint returned an audio MIME type; retrying Standard video", "warning");
        showNotice("HD source returned audio. Retrying with the standard video source.", "info");
        sourceBlob = await fetchBlobWithProgress(mediaProxyUrl(standardUrl, filename, false), reportTransfer);
        usedHdSource = false;
      }
      if (/^audio\//i.test(sourceBlob.type || "")) {
        throw new Error("Provider returned an audio stream instead of video. No MP4 was saved. Try Standard quality or another link.");
      }
    }

    let outputBlob = sourceBlob;
    const needsVideoProcessing = !isMusic && ($("#compressVideo").checked || $("#muteVideo").checked);
    const needsAudioProcessing = isMusic && $("#compressAudio").checked;

    if (!isMusic) {
      const standardUrl = state.media.media.standard;
      const useStandardFallback = async () => {
        if (!standardUrl || standardUrl === remoteUrl) {
          throw new Error("The selected source does not contain a playable video track, and no separate Standard video source is available.");
        }

        logTerminal("HD video validation failed; requesting Standard fallback", "warning");
        showNotice("HD source is not a usable video. Fetching the Standard video source instead.", "info");
        const standardBlob = await fetchBlobWithProgress(
          mediaProxyUrl(standardUrl, filename, false),
          reportTransfer
        );
        if (/^audio\//i.test(standardBlob.type || "")) {
          throw new Error("TikTok's Standard source also returned audio instead of video. No MP4 was saved.");
        }

        let standardOutput = standardBlob;
        if (needsVideoProcessing) {
          standardOutput = await encodeVideo(standardBlob, filename);
        } else if (!(await hasPlayableVideoTrack(standardBlob))) {
          // A compatible remux/encode can make a real video stream playable on this device.
          standardOutput = await encodeVideoCompatibility(standardBlob);
        }

        if (!(await hasPlayableVideoTrack(standardOutput))) {
          throw new Error("Neither HD nor Standard returned a playable video stream. No MP4 was saved.");
        }

        logTerminal("Standard fallback passed video validation", "success");
        state.media.media.hd = null;
        state.quality = "standard";
        $("#hdQuality").disabled = true;
        $("#hdQuality").classList.remove("selected");
        $("#standardQuality").classList.add("selected");
        setPreviewSource();
        updateDownloadLabel();
        return standardOutput;
      };

      try {
        if (needsVideoProcessing) {
          outputBlob = await encodeVideo(sourceBlob, filename);
        } else if (usedHdSource) {
          outputBlob = await encodeVideoCompatibility(sourceBlob);
        }

        if (!(await hasPlayableVideoTrack(outputBlob))) {
          throw new Error("The selected source did not contain a playable video track.");
        }
      } catch (videoError) {
        if (!usedHdSource) throw videoError;
        outputBlob = await useStandardFallback();
      }
    }

    if (needsAudioProcessing) outputBlob = await encodeMusic(sourceBlob);

    setProgress({
      title: "Export ready",
      stage: "Preparing file on this device",
      detail: formatBytes(outputBlob.size) + " ready to save.",
      percent: 100,
      stageKey: "export"
    });
    saveBlob(outputBlob, filename);
    logTerminal("File handed to the browser download manager · " + filename, "success");
    state.completed[state.tab] = true;
    updateDownloadLabel();
    showNotice("Download started: " + filename, "success");
    finishTerminalOperation("Export handoff completed");
  } catch (error) {
    console.error(error);
    failTerminalOperation(error);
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

  beginTerminalOperation("ANALYZE");
  logTerminal("TikTok URL passed local format validation", "success");
  setBusy(analyzeButton, true, "Analyzing…");
  setApiStatus("Connecting…", false);
  resultSection.hidden = true;
  $("#photoSection").hidden = true;
  $("#photoGrid").replaceChildren();
  state.photoItems = [];
  state.photoSelection.clear();
  try {
    await analyze(url);
    logTerminal("Analysis results rendered in the page", "success");
    finishTerminalOperation("Analysis completed");
    showNotice("Video details loaded. Review the preview and choose your export.", "success");
  } catch (error) {
    failTerminalOperation(error);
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
  logTerminal("Video quality selected · " + state.quality.toUpperCase(), "info");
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
$("#selectAllPhotos").addEventListener("click", () => {
  state.photoSelection = new Set(state.photoItems.map(item => item.index));
  updatePhotoSelectionUI();
});
$("#clearPhotoSelection").addEventListener("click", () => {
  state.photoSelection.clear();
  updatePhotoSelectionUI();
});
$("#downloadSelectedPhotos").addEventListener("click", downloadSelectedPhotos);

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
showUpdateAnnouncementOnce();
analyzeButton.disabled = false;
$("#usageCard").hidden = true;

/* TIKDOWN Downloader report interactions — kept in the main application bundle. */
(() => {
  const report$ = (selector) => document.querySelector(selector);
  const reportView = report$("#reportView");
  const reportForm = report$("#reportForm");
  const openButton = report$("#openReport");
  const backButton = report$("#reportBack");
  const imageInput = report$("#reportImageInput");
  const imagePreview = report$("#reportImagePreview");
  const filePreview = report$("#reportFilePreview");
  const fileName = report$("#reportFileName");
  const statusBox = report$("#reportStatus");
  const submitButton = report$("#submitReport");
  const detailsField = report$("#reportDetails");
  const charCount = report$("#reportCharCount");

  if (!reportView || !reportForm || !openButton || !backButton || !submitButton) {
    console.error("[TIKDOWN report] Required report UI elements are missing.");
    return;
  }

  let selectedImage = null;
  let previewUrl = null;
  let openedAt = Date.now();

  function showReportStatus(message, type = "error") {
    statusBox.hidden = false;
    statusBox.className = "report-status" + (type === "success" ? " success" : "");
    statusBox.textContent = message;
  }

  function clearSelectedImage() {
    selectedImage = null;
    imageInput.value = "";
    filePreview.hidden = true;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    imagePreview.removeAttribute("src");
    fileName.textContent = "";
  }

  function setReportView(active) {
    reportView.hidden = !active;
    document.querySelector(".page-shell")?.classList.toggle("report-mode", active);
    if (active) {
      openedAt = Date.now();
      report$("#reportStartedAt").value = String(openedAt);
      statusBox.hidden = true;
      window.scrollTo({ top: 0, behavior: "smooth" });
      window.setTimeout(() => report$("#reportName")?.focus({ preventScroll: true }), 180);
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  openButton.addEventListener("click", (event) => {
    event.preventDefault();
    setReportView(true);
  });
  backButton.addEventListener("click", (event) => {
    event.preventDefault();
    setReportView(false);
  });

  detailsField?.addEventListener("input", () => {
    charCount.textContent = detailsField.value.length.toLocaleString() + " / 1500";
  });

  imageInput?.addEventListener("change", () => {
    const file = imageInput.files?.[0];
    if (!file) return;
    const allowed = ["image/png", "image/jpeg", "image/webp"];
    if (!allowed.includes(file.type)) {
      clearSelectedImage();
      showReportStatus("Please choose a PNG, JPG, or WebP image.");
      return;
    }
    if (file.size > 1.5 * 1024 * 1024) {
      clearSelectedImage();
      showReportStatus("That image is larger than 1.5 MB. Choose a smaller screenshot.");
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    selectedImage = file;
    previewUrl = URL.createObjectURL(file);
    imagePreview.src = previewUrl;
    fileName.textContent = file.name;
    filePreview.hidden = false;
    statusBox.hidden = true;
  });

  report$("#removeReportImage")?.addEventListener("click", clearSelectedImage);

  function readImageAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("The screenshot could not be read. Choose it again."));
      reader.onload = () => {
        const result = String(reader.result || "");
        const comma = result.indexOf(",");
        if (comma < 0) return reject(new Error("The screenshot data is invalid."));
        resolve(result.slice(comma + 1));
      };
      reader.readAsDataURL(file);
    });
  }

  reportForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!reportForm.checkValidity()) {
      reportForm.reportValidity();
      return;
    }

    const payload = {
      name: report$("#reportName").value.trim(),
      email: report$("#reportEmail").value.trim(),
      category: report$("#reportCategory").value,
      details: detailsField.value.trim(),
      website: report$("#reportWebsite").value,
      startedAt: Number(report$("#reportStartedAt").value),
      page: window.location.pathname,
      userAgent: navigator.userAgent.slice(0, 240)
    };

    if (selectedImage) {
      try {
        payload.image = {
          filename: selectedImage.name,
          contentType: selectedImage.type,
          base64: await readImageAsBase64(selectedImage)
        };
      } catch (error) {
        showReportStatus(error.message || "Could not read the screenshot.");
        return;
      }
    }

    submitButton.disabled = true;
    submitButton.classList.add("is-loading");
    submitButton.querySelector(".report-submit-copy strong").textContent = "Sending report…";
    submitButton.querySelector(".report-submit-copy small").textContent = "CONNECTING TO SUPPORT";
    statusBox.hidden = true;

    try {
      const response = await fetch("/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.ok !== true) {
        const message = response.status === 503
          ? "The report service is not configured yet. Please try again later."
          : response.status === 429
            ? "Too many reports were sent from this connection. Please try again in 15 minutes."
            : result.error || "The report could not be sent. Please try again.";
        throw new Error(message);
      }

      reportForm.reset();
      clearSelectedImage();
      charCount.textContent = "0 / 1500";
      showReportStatus("Report sent successfully. Thank you for helping improve TIKDOWN.", "success");
    } catch (error) {
      showReportStatus(error?.message || "Network error. Please check your connection and try again.");
    } finally {
      submitButton.disabled = false;
      submitButton.classList.remove("is-loading");
      submitButton.querySelector(".report-submit-copy strong").textContent = "Send report";
      submitButton.querySelector(".report-submit-copy small").textContent = "DELIVER TO TIKDOWN SUPPORT";
    }
  });

  window.addEventListener("pagehide", () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  });
})();
