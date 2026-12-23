export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/** Small DOM builder. Text always goes through textContent, never innerHTML. */
export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  node.append(...[].concat(children).filter(Boolean));
  return node;
}

const SVG_NS = "http://www.w3.org/2000/svg";

/** One icon from the sprite in index.html (symbol ids start with "i-"). */
export function icon(name) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "ic");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(SVG_NS, "use");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}

export function formatBytes(value) {
  if (!Number.isFinite(value) || value <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return (value / 1024 ** index).toFixed(index === 0 ? 0 : 1).replace(".", ",") + " " + units[index];
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

export function formatCount(value) {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("id-ID", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

/** "baru saja", "5 menit lalu", "3 jam lalu", "2 hari lalu", then a date. */
export function timeAgo(then, now = Date.now()) {
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 60) return "baru saja";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + " menit lalu";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + " jam lalu";
  const days = Math.floor(hours / 24);
  if (days < 30) return days + " hari lalu";
  return new Date(then).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

/** A file-name-safe piece of text: letters, digits and underscores only. */
export function safeSlug(text, max = 24, fallback = "video") {
  const slug = String(text ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, max).replace(/_+$/g, "");
  return slug || fallback;
}

export function isTikTokHost(hostname) {
  const host = String(hostname).toLowerCase();
  return host === "tiktok.com" || host.endsWith(".tiktok.com");
}

/** Pulls every TikTok link out of pasted text, including TikTok's share message. */
export function extractTikTokUrls(text) {
  const pattern = /(?<![a-z0-9.-])(?:https?:\/\/)?(?:[a-z0-9-]+\.)*tiktok\.com\/[^\s"'<>]*/gi;
  const urls = [];
  for (const raw of String(text || "").match(pattern) || []) {
    const cleaned = raw.replace(/[.,;:!?)\]]+$/, "");
    const withScheme = /^https?:\/\//i.test(cleaned) ? cleaned.replace(/^http:/i, "https:") : "https://" + cleaned;
    try {
      const parsed = new URL(withScheme);
      if (isTikTokHost(parsed.hostname) && parsed.pathname.length > 1 && !urls.includes(parsed.href)) {
        urls.push(parsed.href);
      }
    } catch {
      // not a URL after all
    }
  }
  return urls;
}

export function proxyUrl(remoteUrl, filename = "Tiktok_downloader", inline = false) {
  const params = new URLSearchParams({ url: remoteUrl, name: filename });
  if (inline) params.set("inline", "1");
  return "/api/media?" + params.toString();
}

export function randomFilename(ext) {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return "Tiktok_downloader_" + (10000 + (values[0] % 90000)) + "." + ext;
}

export function clickDownload(href, filename) {
  const anchor = el("a", { href, download: filename, rel: "noopener" });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

export function saveBlob(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  clickDownload(objectUrl, filename);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Downloads with real byte progress. Stops if no data arrives for 60 seconds, or when signal aborts. */
export async function fetchBlobWithProgress(url, onProgress = () => {}, { signal } = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  let idleTimer = null;
  const refresh = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), 60_000);
  };
  try {
    refresh();
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || "Gagal mengambil file (" + response.status + ").");
    }
    const total = Number(response.headers.get("content-length")) || null;
    const type = response.headers.get("content-type") || "application/octet-stream";
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      refresh();
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      onProgress(total ? (received / total) * 100 : null, received, total);
    }
    return new Blob(chunks, { type });
  } catch (error) {
    if (signal?.aborted) throw Object.assign(new Error("Dibatalkan."), { name: "AbortError" });
    if (controller.signal.aborted) {
      throw new Error("Transfer macet: 60 detik tanpa data. Cek koneksi lalu coba lagi.");
    }
    throw error;
  } finally {
    clearTimeout(idleTimer);
    signal?.removeEventListener("abort", cancel);
  }
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Minimal store-only ZIP writer. files: [{ name, data: Uint8Array }] */
export function buildZip(files) {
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
    localView.setUint16(12, 0x0021, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    localParts.push(local, data);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(14, 0x0021, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, name.length, true);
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
