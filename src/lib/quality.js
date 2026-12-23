/* Honest wording about what HD really is, from facts read out of the video files. */
import { formatBytes } from "./util.js";

const decimal = (value, digits = 1) => value.toFixed(digits).replace(".", ",");

/** "576p · 576×1024 · H.264 · 1,1 MB · 2,1 Mbps" */
export function describeInfo(info, duration) {
  if (!info) return "—";
  const parts = [];
  if (info.width && info.height) parts.push(Math.min(info.width, info.height) + "p · " + info.width + "×" + info.height);
  if (info.codec) parts.push(info.codec);
  if (info.bytes) parts.push(formatBytes(info.bytes));
  if (info.bytes && duration > 0) parts.push(decimal((info.bytes * 8) / duration / 1e6) + " Mbps");
  return parts.join(" · ") || "—";
}

/**
 * standard / hd: { width, height, codec, bytes } or null when it could not be read.
 * hasHd: whether the provider offered an HD link at all.
 * Returns { tone: "good" | "same" | "warn" | "unknown", text }.
 */
export function judgeQuality(standard, hd, { hasHd = true, canPlayHevc = true } = {}) {
  if (!hasHd) return { tone: "unknown", text: "Video ini tidak punya versi HD. Yang tersedia hanya Standar." };
  if (!hd) return { tone: "unknown", text: "Kualitas HD belum bisa diperiksa sekarang. Tetap bisa diunduh." };

  const hevcWarning = hd.codec === "H.265" && !canPlayHevc
    ? " HD ini memakai H.265 dan HP ini mungkin tidak bisa memutarnya. Nyalakan “Ubah ke H.264” saat mengunduh."
    : "";

  if (!standard) {
    return { tone: hevcWarning ? "warn" : "unknown", text: "HD: " + describeInfo(hd) + "." + hevcWarning };
  }

  const heightGain = standard.height > 0 ? hd.height / standard.height : 1;
  const sizeGain = standard.bytes > 0 ? hd.bytes / standard.bytes : 1;

  if (heightGain >= 1.15) {
    return {
      tone: hevcWarning ? "warn" : "good",
      text: "HD asli: " + hd.width + "×" + hd.height + " lebih besar dari Standar (" + standard.width + "×" + standard.height + ")." + hevcWarning
    };
  }
  if (sizeGain >= 1.25) {
    return {
      tone: hevcWarning ? "warn" : "same",
      text: "Resolusi HD sama dengan Standar (" + hd.width + "×" + hd.height + "), tapi bitrate-nya lebih tinggi (file " + decimal(sizeGain) + "× lebih besar). Gambar sedikit lebih bersih, bukan lebih besar." + hevcWarning
    };
  }
  return {
    tone: hevcWarning ? "warn" : "same",
    text: "HD sama saja dengan Standar untuk video ini. Pengunggahnya mengunggah kualitas rendah, jadi tidak ada yang bisa ditambah." + hevcWarning
  };
}
