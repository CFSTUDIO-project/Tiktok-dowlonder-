import { FFmpeg } from "@ffmpeg/ffmpeg";
import { log } from "./log.js";

const CORE_SOURCES = [
  "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm",
  "https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm"
];
let engine = null;
let loading = null;
let queue = Promise.resolve();

async function asBlobUrl(url, mimeType) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);
  try {
    const response = await fetch(url, { mode: "cors", cache: "force-cache", signal: controller.signal });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const bytes = await response.arrayBuffer();
    if (!bytes.byteLength) throw new Error("file kosong");
    return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  } finally {
    clearTimeout(timeout);
  }
}

async function load() {
  if (engine) return engine;
  loading ||= (async () => {
    let lastError = null;
    for (const base of CORE_SOURCES) {
      const ffmpeg = new FFmpeg();
      let coreURL = null;
      let wasmURL = null;
      try {
        log("Memuat mesin FFmpeg dari " + new URL(base).hostname);
        [coreURL, wasmURL] = await Promise.all([
          asBlobUrl(base + "/ffmpeg-core.js", "text/javascript"),
          asBlobUrl(base + "/ffmpeg-core.wasm", "application/wasm")
        ]);
        await ffmpeg.load({ coreURL, wasmURL });
        engine = ffmpeg;
        log("Mesin FFmpeg siap", "success");
        return ffmpeg;
      } catch (error) {
        lastError = error;
        log("Sumber FFmpeg gagal, coba cadangan", "warning");
        try { ffmpeg.terminate(); } catch { /* not started */ }
      } finally {
        if (coreURL) URL.revokeObjectURL(coreURL);
        if (wasmURL) URL.revokeObjectURL(wasmURL);
      }
    }
    throw new Error("Mesin pengolah video gagal dimuat. Cek koneksi lalu coba lagi. (" + (lastError?.message || lastError || "tidak diketahui") + ")");
  })();
  try {
    return await loading;
  } finally {
    loading = null;
  }
}

/**
 * Runs one job in the browser. Jobs are queued because one engine cannot run two.
 * build(inputName, outputName) returns the argument list.
 */
export function runFFmpeg(inputBlob, build, { ext, type, onProgress = () => {} }) {
  const job = queue.then(async () => {
    onProgress(null, "Menyiapkan mesin video (sekitar 31 MB saat pertama kali)");
    const ffmpeg = await load();
    const input = "input.bin";
    const output = "output." + ext;
    const report = ({ progress }) => {
      if (Number.isFinite(progress)) onProgress(Math.max(0, Math.min(100, progress * 100)), "Diproses di HP kamu");
    };
    ffmpeg.on("progress", report);
    try {
      await ffmpeg.writeFile(input, new Uint8Array(await inputBlob.arrayBuffer()));
      onProgress(null, "Diproses di HP kamu");
      const code = await ffmpeg.exec(build(input, output));
      if (code !== 0) throw new Error("Proses video gagal. Coba durasi lebih pendek atau kualitas Standar.");
      const data = await ffmpeg.readFile(output);
      if (!data.length) throw new Error("Hasil proses kosong.");
      return new Blob([data], { type });
    } catch (error) {
      // After a crash or running out of memory the engine cannot be trusted with the next job.
      engine = null;
      try { ffmpeg.terminate(); } catch { /* already gone */ }
      if (error instanceof Error) throw error;
      // The library reports a crash inside its worker as plain text, which would show as "undefined".
      log(String(error), "error");
      throw new Error("Proses video gagal, mungkin videonya terlalu besar untuk HP ini. Potong lebih pendek atau pakai kualitas Standar.");
    } finally {
      ffmpeg.off?.("progress", report);
      await ffmpeg.deleteFile(input).catch(() => {});
      await ffmpeg.deleteFile(output).catch(() => {});
    }
  });
  queue = job.catch(() => {});
  return job;
}
