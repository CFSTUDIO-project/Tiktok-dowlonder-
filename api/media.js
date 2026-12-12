const MEDIA_HOSTS = [
  "tikwm.com",
  "tiktokcdn.com",
  "tiktokcdn-us.com",
  "tiktokcdn-eu.com",
  "tiktokcdn.net",
  "tokcdn.com",
  "tiktokv.com",
  "byteoversea.com",
  "ibytedtos.com",
  "ibyteimg.com",
  "byteimg.com"
];

function isAllowedMediaUrl(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return MEDIA_HOSTS.some(domain => host === domain || host.endsWith("." + domain));
  } catch {
    return false;
  }
}

function safeFilename(value) {
  const cleaned = String(value || "Tiktok_downloader").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 90);
  return cleaned || "Tiktok_downloader";
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).end("Method not allowed");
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

  try {
    const upstream = await fetch(remoteUrl, { method: req.method, headers });
    if (!upstream.ok && upstream.status !== 206) {
      return res.status(upstream.status).json({ ok: false, error: "CDN video menolak permintaan media." });
    }

    res.statusCode = upstream.status;
    res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/octet-stream");
    res.setHeader("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
    res.setHeader("Content-Disposition", (inline ? "inline" : "attachment") + '; filename="' + filename + '"');

    const length = upstream.headers.get("content-length");
    const range = upstream.headers.get("content-range");
    if (length) res.setHeader("Content-Length", length);
    if (range) res.setHeader("Content-Range", range);

    if (req.method === "HEAD" || !upstream.body) return res.end();

    const reader = upstream.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(Buffer.from(value))) {
        await new Promise(resolve => res.once("drain", resolve));
      }
    }
    return res.end();
  } catch {
    if (!res.headersSent) return res.status(502).json({ ok: false, error: "Gagal mengambil media dari CDN." });
    return res.end();
  }
}