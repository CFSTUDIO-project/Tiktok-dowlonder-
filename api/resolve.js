import { isSameSite, rateLimit } from "./_guard.js";
import { asNumber, isTikTokUrl, normalizeVideo, quotaFrom } from "./_tikwm.js";

const PAID_ENDPOINT = "https://api.tikwmapi.com/";
const FREE_ENDPOINT = "https://www.tikwm.com/api/";
const ATTEMPT_MS = 18_000;
const USER_AGENT = "TikTokDownloader/2.0 (+https://github.com/CFSTUDIO-project/Tiktok-dowlonder-)";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function callProvider(base, extraHeaders, url, hd) {
  const endpoint = new URL(base);
  endpoint.searchParams.set("url", url);
  if (hd) endpoint.searchParams.set("hd", "1");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ATTEMPT_MS);
  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: { accept: "application/json", "user-agent": USER_AGENT, ...extraHeaders },
      signal: controller.signal
    });
    const json = await response.json().catch(() => null);
    return { response, json };
  } finally {
    clearTimeout(timer);
  }
}

const succeeded = ({ response, json }) => response.ok && Number(json?.code) === 0 && Boolean(json?.data);

/** Says whether a failed paid call is worth retrying on the free endpoint. */
function paidFailure({ response, json }) {
  const code = Number(json?.code);
  const message = typeof json?.msg === "string" ? json.msg : "";
  if (response.status === 401 || code === 10401) {
    return { fallback: true, status: 502, code: 10401, message: "API key ditolak atau belum valid. Periksa Secret TIKWM_API_KEY di Vercel." };
  }
  if (code === 10430) {
    return { fallback: true, status: 429, code, message: "Kuota periode API habis. Cek kuota TikWM atau lepas API key agar memakai jalur gratis." };
  }
  if (response.status === 429 || code === 10429) {
    return { fallback: true, status: 429, code: 10429, message: "Batas request sementara tercapai. Tunggu sebentar lalu coba lagi." };
  }
  if (response.status >= 500 || !json) {
    return { fallback: true, status: 502, code: response.status, message: "Layanan TikWM sedang bermasalah." };
  }
  return { fallback: false, status: 502, code: code || response.status, message: friendly(message) };
}

function friendly(message) {
  if (/pars|check url|not found|private|unavailable/i.test(message)) {
    return "TikWM tidak bisa membaca link ini. Pastikan videonya publik dan linknya benar.";
  }
  return message || "API tidak dapat memproses video ini.";
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Metode tidak diizinkan." });
  }
  if (!isSameSite(req)) {
    return res.status(403).json({ ok: false, code: "FORBIDDEN_ORIGIN", error: "Permintaan dari situs lain tidak diizinkan." });
  }
  const limit = rateLimit(req, "resolve", 40);
  if (!limit.ok) {
    res.setHeader("Retry-After", String(limit.retryAfter));
    return res.status(429).json({ ok: false, code: "RATE_LIMITED", error: "Terlalu banyak permintaan. Coba lagi dalam " + limit.retryAfter + " detik.", retryAfter: limit.retryAfter });
  }

  const rawBody = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
  if (Buffer.byteLength(rawBody, "utf8") > 4096) {
    return res.status(413).json({ ok: false, code: "BODY_TOO_LARGE", error: "Isi permintaan terlalu besar." });
  }

  let body = req.body;
  try {
    if (typeof body === "string") body = JSON.parse(body);
  } catch {
    return res.status(400).json({ ok: false, error: "Isi permintaan bukan JSON yang valid." });
  }

  const inputUrl = typeof body?.url === "string" ? body.url.trim() : "";
  if (!inputUrl || !isTikTokUrl(inputUrl)) {
    return res.status(400).json({ ok: false, code: "INVALID_TIKTOK_URL", error: "Masukkan link video TikTok yang valid (https://www.tiktok.com atau link pendek TikTok)." });
  }
  if (body?.rightsConsent !== true) {
    return res.status(400).json({ ok: false, code: "CONSENT_REQUIRED", error: "Centang dulu pernyataan bahwa video ini milikmu atau kamu punya izin memakainya." });
  }
  const hd = body?.hd !== false;

  const apiKey = process.env.TIKWM_API_KEY;
  let quota = quotaFrom(null);
  let source = "gratis";
  let fallbackReason = "";
  let result = null;
  let failure = null;

  try {
    if (apiKey) {
      let paid = null;
      try {
        paid = await callProvider(PAID_ENDPOINT, { "x-tikwmapi-key": apiKey }, inputUrl, hd);
      } catch (error) {
        failure = { fallback: true, status: error?.name === "AbortError" ? 504 : 502, message: "Tidak dapat menghubungi TikWM API saat ini." };
      }
      if (paid) {
        quota = quotaFrom(paid.response.headers);
        if (succeeded(paid)) {
          result = paid;
          source = "kunci API";
        } else {
          failure = paidFailure(paid);
        }
      }
      if (!result && failure && !failure.fallback) {
        return res.status(failure.status).json({ ok: false, code: failure.code, error: failure.message, quota });
      }
      if (!result) fallbackReason = failure?.message || "";
    }

    if (!result) {
      // The free endpoint allows about one request per second, so one polite retry is worth it.
      for (let attempt = 0; attempt < 2 && !result; attempt += 1) {
        const free = await callProvider(FREE_ENDPOINT, {}, inputUrl, hd);
        if (succeeded(free)) {
          result = free;
        } else if (attempt === 0 && /limit|second/i.test(String(free.json?.msg || ""))) {
          await wait(1300);
        } else {
          const message = friendly(String(free.json?.msg || ""));
          const busy = /limit|second/i.test(String(free.json?.msg || ""));
          return res.status(busy ? 429 : 502).json({
            ok: false,
            code: Number(free.json?.code) || free.response.status,
            error: busy ? "Server gratis sedang sibuk. Coba lagi sebentar." : (fallbackReason ? fallbackReason + " Jalur gratis juga gagal: " + message : message),
            quota
          });
        }
      }
    }

    const data = normalizeVideo(result.json.data);
    if (!data) {
      return res.status(404).json({ ok: false, error: "API tidak mengembalikan video atau foto untuk link ini.", quota });
    }

    return res.status(200).json({
      ok: true,
      data,
      source,
      fallbackReason,
      processedTime: asNumber(result.json.processed_time),
      quota
    });
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    return res.status(timedOut ? 504 : 502).json({
      ok: false,
      error: timedOut ? "TikWM melewati batas waktu. Coba lagi." : "Tidak dapat menghubungi TikWM saat ini."
    });
  }
}
