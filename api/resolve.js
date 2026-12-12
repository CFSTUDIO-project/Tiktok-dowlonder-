import { consumeRequestLimit, isSameOriginRequest } from "../lib/limit.js";

const API_ENDPOINT = "https://api.tikwmapi.com/";

function isTikTokUrl(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "tiktok.com" || host.endsWith(".tiktok.com");
  } catch {
    return false;
  }
}

function asNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

const MEDIA_DOMAINS = [
  "tikwm.com", "tiktokcdn.com", "tiktokcdn-us.com", "tiktokcdn-eu.com",
  "tiktokcdn.net", "tokcdn.com", "tiktokv.com", "byteoversea.com",
  "ibytedtos.com", "ibyteimg.com", "byteimg.com"
];

function safeMediaUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    return MEDIA_DOMAINS.some(domain => host === domain || host.endsWith("." + domain))
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed." });
  }

  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ ok: false, code: "ORIGIN_BLOCKED", error: "Cross-origin request blocked." });
  }

  const rawBody = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
  if (Buffer.byteLength(rawBody, "utf8") > 4096) {
    return res.status(413).json({ ok: false, code: "BODY_TOO_LARGE", error: "Request body is too large." });
  }

  const apiKey = process.env.TIKWM_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      ok: false,
      code: "API_KEY_MISSING",
      error: "API key belum dipasang. Tambahkan TIKWM_API_KEY sebagai Secret di Vercel."
    });
  }

  let body = req.body;
  try {
    if (typeof body === "string") body = JSON.parse(body);
  } catch {
    return res.status(400).json({ ok: false, error: "Request body bukan JSON yang valid." });
  }

  const inputUrl = typeof body?.url === "string" ? body.url.trim() : "";
  const hd = body?.hd === true;

  if (!inputUrl || !isTikTokUrl(inputUrl)) {
    return res.status(400).json({
      ok: false,
      code: "INVALID_TIKTOK_URL",
      error: "Masukkan URL video TikTok yang valid (https://www.tiktok.com atau tautan pendek TikTok)."
    });
  }

  if (body?.rightsConsent !== true) {
    return res.status(400).json({ ok: false, code: "CONSENT_REQUIRED", error: "Please confirm you own this media or have permission to use it." });
  }

  let limit;
  try {
    limit = await consumeRequestLimit(req, res);
  } catch {
    return res.status(503).json({
      ok: false,
      code: "LIMITER_UNAVAILABLE",
      error: "Usage protection is temporarily unavailable. Analysis is paused until protection reconnects."
    });
  }

  if (!limit.allowed) {
    const dailyBlocked = limit.reason === "USER_DAILY_LIMIT";
    const retryAt = dailyBlocked ? limit.resetAt : limit.ipResetAt;
    const seconds = retryAt ? Math.max(1, Math.ceil((retryAt - Date.now()) / 1000)) : 60;
    res.setHeader("Retry-After", String(seconds));
    return res.status(429).json({
      ok: false,
      code: dailyBlocked ? "USER_DAILY_LIMIT" : "IP_RATE_LIMIT",
      error: dailyBlocked
        ? "Daily analysis limit reached. Your next request slot becomes available 24 hours after an earlier request."
        : "Too many requests from this network. Please wait a minute and try again.",
      limit: { limit: limit.limit, used: limit.used, remaining: limit.remaining, resetAt: limit.resetAt },
      retryAt
    });
  }

  // The persistent limiter counts each accepted attempt before contacting TikWM.
  const endpoint = new URL(API_ENDPOINT);
  endpoint.searchParams.set("url", inputUrl);
  if (hd) endpoint.searchParams.set("hd", "1");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);

  try {
    const upstream = await fetch(endpoint, {
      method: "GET",
      headers: {
        "x-tikwmapi-key": apiKey,
        "accept": "application/json",
        "user-agent": "TikTokDownloader/1.0 (+https://github.com/CFSTUDIO-project/Tiktok-dowlonder-)"
      },
      signal: controller.signal
    });

    const quota = {
      minuteLimit: asNumber(upstream.headers.get("x-ratelimit-limit")),
      minuteRemaining: asNumber(upstream.headers.get("x-ratelimit-remaining")),
      minuteResetSeconds: asNumber(upstream.headers.get("x-ratelimit-reset")),
      periodLimit: asNumber(upstream.headers.get("x-ratelimit-quota-limit")),
      periodRemaining: asNumber(upstream.headers.get("x-ratelimit-quota-remaining")),
      periodResetSeconds: asNumber(upstream.headers.get("x-ratelimit-quota-reset"))
    };

    let result;
    try {
      result = await upstream.json();
    } catch {
      return res.status(502).json({ ok: false, error: "Respons API bukan JSON yang valid.", quota, limit: { limit: limit.limit, used: limit.used, remaining: limit.remaining, resetAt: limit.resetAt } });
    }

    if (!upstream.ok || Number(result?.code) !== 0 || !result?.data) {
      const code = Number(result?.code);
      const status = upstream.status === 429 || code === 10429 || code === 10430
        ? 429
        : upstream.status === 401 || code === 10401
          ? 502
          : 502;

      let message = typeof result?.msg === "string" ? result.msg : "API tidak dapat memproses video ini.";
      if (code === 10401) message = "API key ditolak atau belum valid. Periksa Secret TIKWM_API_KEY di Vercel.";
      if (code === 10429) message = "Batas request sementara tercapai. Tunggu sampai jendela rate limit di-reset.";
      if (code === 10430) message = "Kuota periode API habis. Cek quota reset atau paket akun TikWM.";

      return res.status(status).json({ ok: false, code: code || upstream.status, error: message, quota, limit: { limit: limit.limit, used: limit.used, remaining: limit.remaining, resetAt: limit.resetAt } });
    }

    const video = result.data;
    const author = video.author || {};
    const musicInfo = video.music_info || {};

    const media = {
      standard: safeMediaUrl(video.play),
      hd: safeMediaUrl(video.hdplay),
      watermarked: safeMediaUrl(video.wmplay),
      music: safeMediaUrl(video.music) || safeMediaUrl(musicInfo.play)
    };

    // TikWM exposes photo-mode slides as data.images (a list of image URLs).
    // Keep only HTTPS URLs on known TikTok/TikWM media hosts before they reach the proxy.
    const rawImages = Array.isArray(video.images) ? video.images : [];
    const images = rawImages
      .map(item => typeof item === "string" ? item : item?.url || item?.image_url || item?.src)
      .map(safeMediaUrl)
      .filter(Boolean)
      .slice(0, 50);

    // Some provider responses may additionally expose paired still + motion media.
    // TikWM's public post schema currently documents images, not a guaranteed Live Photo field,
    // so this remains optional and is shown only when usable URLs are actually present.
    const rawLivePhotos = Array.isArray(video.live_photo) ? video.live_photo : [];
    const livePhotos = rawLivePhotos.map((item, index) => {
      if (typeof item === "string") return null;
      const imageUrl = safeMediaUrl(item?.image || item?.image_url || item?.photo || images[index]);
      const videoUrl = safeMediaUrl(item?.video || item?.video_url || item?.motion || item?.play);
      return imageUrl && videoUrl ? { imageUrl, videoUrl } : null;
    }).filter(Boolean);

    if (!media.standard && !media.hd && !media.watermarked && images.length === 0) {
      return res.status(404).json({ ok: false, error: "API tidak mengembalikan video atau foto untuk tautan ini.", quota, limit: { limit: limit.limit, used: limit.used, remaining: limit.remaining, resetAt: limit.resetAt } });
    }

    return res.status(200).json({
      ok: true,
      limit: { limit: limit.limit, used: limit.used, remaining: limit.remaining, resetAt: limit.resetAt },
      data: {
        id: String(video.id || video.aweme_id || ""),
        title: typeof video.title === "string" ? video.title : "TikTok video",
        cover: typeof video.cover === "string" ? video.cover : "",
        duration: asNumber(video.duration),
        size: asNumber(video.size),
        hdSize: asNumber(video.hd_size),
        author: {
          name: typeof author.nickname === "string" ? author.nickname : "TikTok creator",
          username: typeof author.unique_id === "string" ? author.unique_id : "",
          avatar: typeof author.avatar === "string" ? author.avatar : ""
        },
        musicInfo: {
          title: typeof musicInfo.title === "string" ? musicInfo.title : "Original sound",
          author: typeof musicInfo.author === "string" ? musicInfo.author : ""
        },
        media,
        type: images.length && !media.standard && !media.hd && !media.watermarked ? "photo" : "video",
        images,
        livePhotos
      },
      processedTime: asNumber(result.processed_time),
      quota
    });
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    return res.status(timedOut ? 504 : 502).json({
      ok: false,
      error: timedOut
        ? "TikWM API melewati batas waktu. Coba lagi."
        : "Tidak dapat menghubungi TikWM API saat ini.",
      limit: { limit: limit.limit, used: limit.used, remaining: limit.remaining, resetAt: limit.resetAt }
    });
  } finally {
    clearTimeout(timeout);
  }
}