import { isSameSite } from "./_guard.js";
import { MEDIA_DOMAINS } from "./_tikwm.js";

function isAllowedMediaUrl(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return MEDIA_DOMAINS.some(domain => host === domain || host.endsWith("." + domain));
  } catch {
    return false;
  }
}

function safeFilename(value) {
  const cleaned = String(value || "Tiktok_downloader").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 90);
  return cleaned || "Tiktok_downloader";
}

async function fetchAllowedMedia(remoteUrl, options) {
  let currentUrl = remoteUrl;
  for (let hop = 0; hop <= 3; hop += 1) {
    const response = await fetch(currentUrl, { ...options, redirect: "manual" });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;

    const location = response.headers.get("location");
    await response.body?.cancel().catch(() => {});
    if (!location || hop === 3) throw new Error("Media redirect chain is invalid.");

    const nextUrl = new URL(location, currentUrl).href;
    if (!isAllowedMediaUrl(nextUrl)) throw new Error("Media redirect host is not allowed.");
    currentUrl = nextUrl;
  }
  throw new Error("Media redirect limit reached.");
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).end("Metode tidak diizinkan.");
  }
  // Stops other websites from hot-linking this proxy through their visitors' browsers.
  if (!isSameSite(req)) {
    return res.status(403).json({ ok: false, code: "FORBIDDEN_ORIGIN", error: "Permintaan dari situs lain tidak diizinkan." });
  }

  const remoteUrl = typeof req.query?.url === "string" ? req.query.url : "";
  if (!remoteUrl || !isAllowedMediaUrl(remoteUrl)) {
    return res.status(400).json({ ok: false, error: "Media URL tidak valid atau host tidak diizinkan." });
  }

  const filename = safeFilename(req.query?.name);
  const inline = req.query?.inline === "1";
  const headers = {
    "user-agent": "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36",
    "accept": "*/*"
  };
  if (req.headers.range) headers.range = req.headers.range;

  const controller = new AbortController();
  let idleTimer = null;
  const idleTimeoutMs = 60_000;
  const refreshIdleTimeout = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), idleTimeoutMs);
  };
  const abortIfClientDisconnects = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once("close", abortIfClientDisconnects);

  try {
    refreshIdleTimeout();
    const upstream = await fetchAllowedMedia(remoteUrl, {
      method: req.method,
      headers,
      signal: controller.signal
    });
    if (!upstream.ok && upstream.status !== 206) {
      return res.status(upstream.status).json({ ok: false, error: "CDN menolak permintaan media." });
    }

    res.statusCode = upstream.status;
    res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/octet-stream");
    res.setHeader("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
    res.setHeader("Content-Disposition", (inline ? "inline" : "attachment") + '; filename="' + filename + '"');

    const length = upstream.headers.get("content-length");
    const range = upstream.headers.get("content-range");
    if (length) res.setHeader("Content-Length", length);
    if (range) res.setHeader("Content-Range", range);

    if (req.method === "HEAD" || !upstream.body) {
      if (!res.destroyed && !res.writableEnded) res.end();
      return;
    }

    const reader = upstream.body.getReader();
    for (;;) {
      refreshIdleTimeout();
      const { done, value } = await reader.read();
      if (done) break;
      refreshIdleTimeout();

      if (!res.write(Buffer.from(value))) {
        await new Promise(resolve => {
          const cleanup = () => {
            res.off("drain", onDrain);
            res.off("close", onClose);
            res.off("error", onClose);
          };
          const onDrain = () => {
            cleanup();
            resolve();
          };
          const onClose = () => {
            cleanup();
            resolve();
          };
          res.once("drain", onDrain);
          res.once("close", onClose);
          res.once("error", onClose);
        });
        if (res.destroyed || controller.signal.aborted) {
          await reader.cancel().catch(() => {});
          return;
        }
      }
    }

    if (!res.destroyed && !res.writableEnded) res.end();
  } catch (error) {
    if (!res.headersSent && !res.destroyed) {
      const timedOut = controller.signal.aborted;
      return res.status(timedOut ? 504 : 502).json({
        ok: false,
        error: timedOut
          ? "CDN terlalu lama tidak mengirim data. Silakan coba lagi."
          : "Gagal mengambil media dari CDN atau redirect tidak diizinkan."
      });
    }
    if (!res.destroyed && !res.writableEnded) res.end();
  } finally {
    clearTimeout(idleTimer);
    res.off("close", abortIfClientDisconnects);
  }
}
