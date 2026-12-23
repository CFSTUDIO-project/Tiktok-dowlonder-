/* Many links at once: read each one, fetch its video, then offer everything as one ZIP. */
import { $, el, extractTikTokUrls, formatBytes, proxyUrl, fetchBlobWithProgress, buildZip, saveBlob, sleep, safeSlug } from "../lib/util.js";
import { resolveLink } from "../lib/api.js";
import { progress, toast } from "../lib/ui.js";
import { log } from "../lib/log.js";

const MAX_LINKS = 20;
const MAX_BYTES = 150 * 1024 * 1024;
const GAP_MS = 1200; // the free provider allows about one request per second

let files = [];
let running = false;
let stopping = false;
let ensureConsent = () => true;

function shortUrl(url) {
  try {
    const parsed = new URL(url);
    const text = parsed.hostname.replace(/^www\./, "") + parsed.pathname;
    return text.length > 44 ? text.slice(0, 43) + "…" : text;
  } catch {
    return url.slice(0, 44);
  }
}

function makeRow(url) {
  const title = el("strong", { text: shortUrl(url) });
  const note = el("small", { text: "Menunggu giliran" });
  const node = el("li", { class: "row", "data-state": "wait" }, [
    el("span", { class: "row-state", "aria-hidden": "true" }),
    el("div", { class: "row-main" }, [title, note])
  ]);
  return {
    node,
    title: (text) => { title.textContent = text; },
    set(state, text) {
      node.dataset.state = state;
      note.textContent = text;
    }
  };
}

/** One retry when the provider says "too fast" and tells us how long to wait. */
async function resolveWithRetry(url) {
  try {
    return await resolveLink(url, { hd: true });
  } catch (error) {
    if ((error.code === "RATE_LIMITED" || error.status === 429) && error.retryAfter && error.retryAfter <= 20) {
      await sleep((error.retryAfter + 1) * 1000);
      return resolveLink(url, { hd: true });
    }
    throw error;
  }
}

function setButtons() {
  const start = $("#batchStart");
  start.querySelector("span").textContent = running ? (stopping ? "Berhenti…" : "Hentikan") : "Ambil semua";
  start.disabled = stopping;
  $("#batchSave").hidden = running || files.length === 0;
  $("#batchSave").querySelector("span").textContent = "Simpan ZIP (" + files.length + " video)";
}

async function run() {
  if (running) {
    stopping = true;
    setButtons();
    return;
  }
  const urls = extractTikTokUrls($("#batchInput").value).slice(0, MAX_LINKS);
  if (!urls.length) {
    toast("Tempel minimal satu link TikTok, satu per baris.", "error");
    $("#batchInput").focus();
    return;
  }
  if (!ensureConsent()) return;

  const list = $("#batchList");
  list.replaceChildren();
  const rows = urls.map(makeRow);
  rows.forEach((row) => list.append(row.node));
  files = [];
  running = true;
  stopping = false;
  setButtons();

  let bytes = 0;
  let good = 0;
  let bad = 0;
  try {
    for (let index = 0; index < urls.length; index += 1) {
      const row = rows[index];
      if (stopping) {
        row.set("fail", "Dihentikan");
        bad += 1;
        continue;
      }
      progress.show("Mengambil banyak link", (index / urls.length) * 100, "Link " + (index + 1) + " dari " + urls.length);
      row.set("run", "Membaca link…");
      try {
        const { data } = await resolveWithRetry(urls[index]);
        row.title(data.title || shortUrl(urls[index]));
        const remote = data.media.hd || data.media.standard || data.media.watermarked;
        if (!remote) {
          row.set("fail", "Postingan foto. Buka satu per satu lewat kolom di atas.");
          bad += 1;
        } else if (bytes >= MAX_BYTES) {
          row.set("fail", "Dilewati: ZIP sudah penuh (150 MB). Ambil sisanya di putaran berikutnya.");
          bad += 1;
        } else {
          const name = String(index + 1).padStart(2, "0") + "_" + safeSlug(data.author?.username || data.author?.name, 18, "kreator") + "_" + safeSlug(data.id, 20, "video") + ".mp4";
          const blob = await fetchBlobWithProgress(proxyUrl(remote, name), (percent, received) => {
            row.set("run", percent ? "Mengunduh " + Math.round(percent) + "%" : "Mengunduh " + formatBytes(received));
          });
          if (bytes + blob.size > MAX_BYTES) {
            row.set("fail", "Dilewati: melewati batas ZIP 150 MB.");
            bad += 1;
          } else {
            bytes += blob.size;
            files.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
            row.set("ok", formatBytes(blob.size) + (data.media.hd ? " · kualitas terbaik" : ""));
            good += 1;
          }
        }
      } catch (error) {
        row.set("fail", error?.message || "Gagal diambil.");
        bad += 1;
      }
      if (index < urls.length - 1 && !stopping) await sleep(GAP_MS);
    }
    const summary = good + " berhasil" + (bad ? ", " + bad + " gagal atau dilewati" : "");
    progress.done("Selesai", summary);
    log("Banyak link: " + summary, good ? "success" : "warning");
    if (good) toast("Selesai. " + summary + ". Ketuk “Simpan ZIP”.", "ok");
    else toast("Tidak ada video yang berhasil diambil.", "error");
  } finally {
    running = false;
    stopping = false;
    setButtons();
  }
}

/** ensure() must return true when the rights checkbox is ticked (and tell the person when it is not). */
export function initBatch({ ensure }) {
  ensureConsent = ensure;
  const toggle = $("#batchToggle");
  toggle.addEventListener("click", () => {
    const open = $("#batchPanel").hidden;
    $("#batchPanel").hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) $("#batchInput").focus();
  });
  $("#batchStart").addEventListener("click", run);
  $("#batchSave").addEventListener("click", () => {
    if (!files.length) return;
    saveBlob(buildZip(files), "Tiktok_downloader_" + files.length + "_video.zip");
    toast("ZIP disimpan: " + files.length + " video.", "ok");
  });
}

/** Opens the batch panel with links filled in (used when a pasted text holds several links). */
export function fillBatch(urls) {
  $("#batchInput").value = urls.join("\n");
  $("#batchPanel").hidden = false;
  $("#batchToggle").setAttribute("aria-expanded", "true");
}
