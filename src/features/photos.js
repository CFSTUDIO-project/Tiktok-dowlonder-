/* Photo posts: pick slides, then save one file or a ZIP. Live photos bring their short video along. */
import { $, $$, el, icon, formatBytes, proxyUrl, fetchBlobWithProgress, buildZip, saveBlob, safeSlug } from "../lib/util.js";
import { progress, toast } from "../lib/ui.js";
import { log } from "../lib/log.js";

const MAX_BYTES = 120 * 1024 * 1024;

let items = [];
let postId = "foto";
let busy = false;
let ensureConsent = () => true;

function extensionOf(blob, remoteUrl) {
  const mime = (blob.type || "").toLowerCase();
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("heic")) return "heic";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  try {
    const match = new URL(remoteUrl).pathname.toLowerCase().match(/\.(jpg|jpeg|png|webp|gif|heic)$/);
    if (match) return match[1] === "jpeg" ? "jpg" : match[1];
  } catch {
    // keep the default
  }
  return "jpg";
}

const boxes = () => $$("#photoGrid input[type=checkbox]");

function refresh() {
  const checked = boxes().filter((box) => box.checked).length;
  $("#selectAllPhotos").textContent = items.length && checked === items.length ? "Kosongkan" : "Pilih semua";
  const button = $("#downloadPhotos");
  button.disabled = busy || checked === 0;
  button.setAttribute("aria-busy", busy ? "true" : "false");
  button.querySelector("span").textContent = busy ? "Menyiapkan…" : checked ? "Unduh " + checked + " foto" : "Pilih foto dulu";
}

async function download() {
  if (busy || !ensureConsent()) return;
  const boxList = boxes();
  const chosen = items.filter((_, index) => boxList[index]?.checked);
  if (!chosen.length) return;

  busy = true;
  refresh();
  const files = [];
  const tasks = chosen.reduce((sum, item) => sum + 1 + (item.motionUrl ? 1 : 0), 0);
  let finished = 0;
  let bytes = 0;

  const fetchPart = async (url, label, name) => {
    const blob = await fetchBlobWithProgress(proxyUrl(url, name), (percent, received, total) => {
      const part = Number.isFinite(percent) ? percent / 100 : 0;
      progress.show("Mengambil foto", ((finished + part) / tasks) * 100, label + " · " + formatBytes(received) + (total ? " dari " + formatBytes(total) : ""));
    });
    bytes += blob.size;
    if (bytes > MAX_BYTES) throw new Error("Pilihan melewati 120 MB. Kurangi jumlah foto supaya aman di HP.");
    finished += 1;
    return blob;
  };

  try {
    progress.show("Mengambil foto", 0, "Satu per satu supaya HP tidak berat");
    for (const item of chosen) {
      const number = String(item.index + 1).padStart(2, "0");
      const base = "Tiktok_" + postId + "_foto_" + number;
      log("Mengambil foto " + (item.index + 1));
      const image = await fetchPart(item.url, "Foto " + (item.index + 1), base);
      files.push({ name: base + "." + extensionOf(image, item.url), data: new Uint8Array(await image.arrayBuffer()) });
      if (item.motionUrl) {
        const motion = await fetchPart(item.motionUrl, "Gerak foto " + (item.index + 1), base + "_gerak");
        files.push({ name: base + "_gerak.mp4", data: new Uint8Array(await motion.arrayBuffer()) });
      }
    }

    if (files.length === 1) {
      saveBlob(new Blob([files[0].data]), files[0].name);
      progress.done("Foto tersimpan", files[0].name);
    } else {
      progress.show("Membuat ZIP", 100, files.length + " file dikemas di HP-mu");
      saveBlob(buildZip(files), "Tiktok_" + postId + "_foto.zip");
      progress.done("ZIP tersimpan", files.length + " file · " + formatBytes(bytes));
    }
    log("Foto selesai: " + files.length + " file, " + formatBytes(bytes), "success");
  } catch (error) {
    progress.hide();
    toast(error?.message || "Foto gagal diunduh. Coba lagi.", "error");
  } finally {
    busy = false;
    refresh();
  }
}

/** Call once. ensure() must return true when the rights checkbox is ticked (and tell the person when it is not). */
export function initPhotos({ ensure }) {
  ensureConsent = ensure;
  $("#downloadPhotos").addEventListener("click", download);
  $("#selectAllPhotos").addEventListener("click", () => {
    const all = boxes().every((box) => box.checked);
    boxes().forEach((box) => { box.checked = !all; });
    refresh();
  });
}

export function showPhotos(data) {
  const grid = $("#photoGrid");
  const section = $("#photoSection");
  const images = Array.isArray(data?.images) ? data.images : [];
  postId = safeSlug(data?.id, 20, "foto");
  items = images.map((url, index) => {
    const live = (data.livePhotos || []).find((entry) => entry.imageUrl === url) || (data.livePhotos || [])[index] || null;
    return { url, index, motionUrl: live?.videoUrl || null };
  });
  grid.replaceChildren();
  section.hidden = items.length === 0;
  if (!items.length) return;

  for (const item of items) {
    const input = el("input", { type: "checkbox", checked: true, "aria-label": "Foto " + (item.index + 1) + (item.motionUrl ? ", dengan gerak" : "") });
    input.addEventListener("change", refresh);
    grid.append(el("li", { class: "photo" }, [
      el("label", {}, [
        input,
        el("img", { src: proxyUrl(item.url, "foto", true), alt: "", loading: "lazy", decoding: "async" }),
        el("span", { class: "photo-check" }, [icon("check")]),
        item.motionUrl ? el("small", { class: "photo-badge", text: "+ gerak" }) : null
      ])
    ]));
  }
  refresh();
}

export function clearPhotos() {
  items = [];
  $("#photoGrid").replaceChildren();
  $("#photoSection").hidden = true;
}
