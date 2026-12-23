/* Tikdown: read a TikTok link, show what is in it, and hand each part to its feature. */
import "./style.css";
import { $, extractTikTokUrls, formatBytes, formatCount, formatDuration, proxyUrl, fetchBlobWithProgress } from "./lib/util.js";
import { toast, progress, initTabs } from "./lib/ui.js";
import { log } from "./lib/log.js";
import { resolveLink } from "./lib/api.js";
import { initPhotos, showPhotos, clearPhotos } from "./features/photos.js";
import { initHistory, rememberClip } from "./features/history.js";
import { initBatch, fillBatch } from "./features/batch.js";
import { initVideo, showVideo, clearVideo } from "./features/video.js";
import { initTools, showTools } from "./features/tools.js";
import { initStudio } from "./studio/studio.js";

const NOTICE_KEY = "tikdown:update-notice:2026-12-23:v2";

let clip = null;
let analysing = false;
let studio = null;
let selectTab = () => {};

/* ---------- messages ---------- */

function notice(text = "") {
  const box = $("#notice");
  box.textContent = text;
  box.hidden = !text;
}

/** Nothing is fetched before the person says the video is theirs to use. */
function ensureConsent() {
  const box = $("#rightsConsent");
  if (box.checked) return true;
  notice("Centang dulu pernyataan bahwa video ini milikmu atau kamu punya izinnya.");
  box.closest("label").scrollIntoView({ behavior: "smooth", block: "center" });
  box.focus({ preventScroll: true });
  return false;
}

function apiState(state, text) {
  $(".api-indicator").dataset.state = state;
  $("#apiStatus").textContent = text;
}

function humanWait(seconds) {
  if (seconds < 90) return Math.ceil(seconds) + " detik";
  if (seconds < 5400) return Math.round(seconds / 60) + " menit";
  if (seconds < 172800) return Math.round(seconds / 3600) + " jam";
  return Math.round(seconds / 86400) + " hari";
}

function showQuota(quota) {
  if (!quota) return;
  const { periodLimit: limit, periodRemaining: remaining, periodResetSeconds: reset } = quota;
  if (limit === null && remaining === null) return;
  const number = (value) => Number(value).toLocaleString("id-ID");
  $("#quotaCard").hidden = false;
  $("#quotaTitle").textContent = remaining === null ? "Kuota API" : "Sisa kuota " + number(remaining);
  const detail = [];
  if (limit !== null) detail.push("dari " + number(limit) + " permintaan");
  if (Number.isFinite(reset)) detail.push("diisi ulang " + humanWait(reset) + " lagi");
  $("#quotaDetail").textContent = detail.join(", ");
  $("#quotaMeter").style.width = limit > 0 && remaining !== null ? Math.max(0, Math.min(100, (remaining / limit) * 100)) + "%" : "0%";
}

/* ---------- the analysed post ---------- */

function render(data) {
  clip = data;
  const photos = data.type === "photo" || data.images?.length > 0;
  const result = $("#resultSection");
  result.hidden = false;
  result.classList.toggle("is-photo", photos);

  const avatar = $("#authorAvatar");
  avatar.hidden = !data.author?.avatar;
  avatar.onerror = () => { avatar.hidden = true; };
  if (data.author?.avatar) avatar.src = proxyUrl(data.author.avatar, "avatar", true);
  else avatar.removeAttribute("src");

  $("#clipTitle").textContent = data.title || "Tanpa judul";
  const meta = [data.author?.username ? "@" + data.author.username : data.author?.name];
  if (photos) meta.push((data.images?.length || 0) + " foto");
  else if (data.duration) meta.push("durasi " + formatDuration(data.duration));
  if (data.stats?.plays) meta.push(formatCount(data.stats.plays) + " kali diputar");
  $("#clipMeta").textContent = meta.filter(Boolean).join(", ");

  // In a photo post the pictures are the point, so they move up under the title.
  const gallery = $("#photoSection");
  if (photos) $(".clip-head", result).after(gallery);
  else result.after(gallery);
  $(".stage", result).hidden = photos;
  $("#tab-video").hidden = photos;
  $("#tab-tools").hidden = photos;
  showTools(data);
  if (photos) {
    clearVideo();
    showPhotos(data);
    selectTab("tab-audio");
  } else {
    clearPhotos();
    showVideo(data);
    selectTab("tab-video");
  }
}

/** What the lyric studio may load from the analysed post. */
function currentForStudio() {
  if (!clip) return null;
  const photos = clip.type === "photo" || clip.images?.length > 0;
  // Standard first: it is smaller and every phone can decode it on a canvas.
  const source = photos ? clip.media?.music : clip.media?.standard || clip.media?.hd || clip.media?.music;
  if (!source) return null;
  return {
    id: clip.id,
    title: clip.title || "Video TikTok",
    cover: clip.originCover || clip.cover || "",
    sound: { title: clip.musicInfo?.title || "", author: clip.musicInfo?.author || "" },
    load: (onProgress, signal) => {
      if (!$("#rightsConsent").checked) return Promise.reject(new Error("Centang dulu pernyataan izin di halaman utama."));
      return fetchBlobWithProgress(proxyUrl(source, "studio", true), (percent, received, total) => {
        onProgress(percent, formatBytes(received) + (total ? " dari " + formatBytes(total) : ""));
      }, { signal });
    }
  };
}

/* ---------- analysing a link ---------- */

function setAnalysing(on) {
  analysing = on;
  const button = $("#analyzeButton");
  button.disabled = on;
  button.setAttribute("aria-busy", String(on));
  $("span", button).textContent = on ? "Menganalisis…" : "Analisis";
}

const syncClear = () => { $("#clearUrl").hidden = !$("#tiktokUrl").value; };

async function analyse(text) {
  if (analysing) return;
  const urls = extractTikTokUrls(text);
  if (!urls.length) {
    notice(text.trim() ? "Itu belum terlihat seperti link TikTok. Salin link lewat tombol Bagikan di TikTok." : "Tempel dulu link TikTok-nya.");
    $("#tiktokUrl").focus();
    return;
  }
  if (!ensureConsent()) return;
  notice();
  const url = urls[0];
  $("#tiktokUrl").value = url;
  syncClear();
  if (urls.length > 1) {
    fillBatch(urls);
    toast(urls.length + " link terdeteksi. Yang pertama dibuka di sini, semuanya ada di “Banyak link”.");
  }

  setAnalysing(true);
  apiState("warn", "Menghubungi API");
  progress.show("Membaca link…", null, "Bertanya ke penyedia data");
  log("Menganalisis link");
  try {
    const result = await resolveLink(url, { hd: true });
    apiState("ok", "API " + result.source);
    if (result.fallbackReason) log("Memakai jalur gratis: " + result.fallbackReason, "warning");
    showQuota(result.quota);
    render(result.data);
    rememberClip(result.data, url);
    studio.refresh();
    progress.done("Siap diunduh");
    log("Analisis berhasil", "success");
    $("#resultSection").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    progress.hide();
    const serverProblem = !error.status || error.status >= 500 || error.status === 429;
    apiState(serverProblem ? "bad" : "warn", serverProblem ? "API bermasalah" : "Link ditolak");
    notice(error.message + (error.retryAfter && !/detik/.test(error.message) ? " Coba lagi dalam " + humanWait(error.retryAfter) + "." : ""));
    showQuota(error.quota);
    log(error.message, "error");
  } finally {
    setAnalysing(false);
  }
}

/** Fills the box from any text: a link, or TikTok's whole share message. */
function takeText(text) {
  const urls = extractTikTokUrls(text);
  $("#tiktokUrl").value = urls[0] || text.trim();
  syncClear();
  if (!urls.length) return notice("Teks itu tidak berisi link TikTok.");
  notice();
  if (urls.length > 1) {
    fillBatch(urls);
    toast(urls.length + " link terdeteksi, semuanya sudah ada di “Banyak link”.");
  }
}

async function paste() {
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) return toast("Clipboard masih kosong.", "error");
    takeText(text);
  } catch {
    toast("Browser tidak mengizinkan membaca clipboard. Tahan di kolom link lalu pilih Tempel.", "error");
    $("#tiktokUrl").focus();
  }
}

/** A link shared from the TikTok app to the installed site arrives in the address. */
function readShared() {
  const params = new URLSearchParams(window.location.search);
  const shared = [params.get("url"), params.get("text"), params.get("title")].filter(Boolean).join(" ");
  if (!shared) return;
  window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  takeText(shared);
  if (extractTikTokUrls(shared).length) notice("Link dari menu Bagikan sudah masuk. Centang izin, lalu ketuk Analisis.");
}

function showUpdateOnce() {
  try {
    if (localStorage.getItem(NOTICE_KEY)) return;
    localStorage.setItem(NOTICE_KEY, "1");
  } catch {
    return;
  }
  const box = $("#updateToast");
  box.hidden = false;
  requestAnimationFrame(() => box.classList.add("is-visible"));
  setTimeout(() => {
    box.classList.remove("is-visible");
    setTimeout(() => { box.hidden = true; }, 300);
  }, 1750);
}

/* ---------- start ---------- */

function start() {
  selectTab = initTabs($("#resultSection [role=tablist]"));
  initVideo({ ensure: ensureConsent });
  initTools({ ensure: ensureConsent });
  initPhotos({ ensure: ensureConsent });
  initBatch({ ensure: ensureConsent });
  initHistory({
    openLink: (url) => {
      $("#tiktokUrl").value = url;
      syncClear();
      window.scrollTo({ top: 0, behavior: "smooth" });
      analyse(url);
    }
  });
  studio = initStudio({ getCurrent: currentForStudio });

  $("#analyzeForm").addEventListener("submit", (event) => {
    event.preventDefault();
    analyse($("#tiktokUrl").value);
  });
  $("#pasteButton").addEventListener("click", paste);
  $("#tiktokUrl").addEventListener("input", syncClear);
  $("#tiktokUrl").addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text") || "";
    if (!extractTikTokUrls(text).length) return;
    event.preventDefault();
    takeText(text);
  });
  $("#clearUrl").addEventListener("click", () => {
    $("#tiktokUrl").value = "";
    syncClear();
    notice();
    $("#tiktokUrl").focus();
  });
  $("#rightsConsent").addEventListener("change", (event) => {
    if (event.target.checked) notice();
  });
  $("#openStudio").addEventListener("click", () => studio.open());
  $("#lyricsFromAudio").addEventListener("click", () => studio.open({ current: true }));

  // Leaving the report page must not reload the site and lose the analysed video.
  $("#reportBack").addEventListener("click", (event) => {
    event.preventDefault();
    const top = window.scrollY;
    window.location.hash = "";
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    window.scrollTo(0, top);
  });

  readShared();
  showUpdateOnce();
  log("Tikdown siap");
}

start();
