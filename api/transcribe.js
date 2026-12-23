import { isSameSite, rateLimit } from "./_guard.js";

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions";
const MAX_BYTES = 4_400_000; // Vercel rejects request bodies above 4.5 MB
const TIMEOUT_MS = 50_000;

async function readBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BYTES) throw Object.assign(new Error("too large"), { tooLarge: true });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const looksLikeWav = (bytes) =>
  bytes.length > 44 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WAVE";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  const key = process.env.GROQ_API_KEY;
  const model = process.env.GROQ_MODEL || "whisper-large-v3";

  if (req.method === "GET") {
    return res.status(200).json({ ok: true, cloud: Boolean(key), model: key ? model : null });
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ ok: false, error: "Metode tidak diizinkan." });
  }
  if (!isSameSite(req)) {
    return res.status(403).json({ ok: false, code: "FORBIDDEN_ORIGIN", error: "Permintaan dari situs lain tidak diizinkan." });
  }
  if (!key) {
    return res.status(503).json({ ok: false, code: "CLOUD_OFF", error: "Mode Cloud belum aktif. Pakai mode Di perangkat, atau tambahkan GROQ_API_KEY di Vercel." });
  }
  const limit = rateLimit(req, "transcribe", 15);
  if (!limit.ok) {
    res.setHeader("Retry-After", String(limit.retryAfter));
    return res.status(429).json({ ok: false, code: "RATE_LIMITED", error: "Terlalu banyak potongan audio. Coba lagi dalam " + limit.retryAfter + " detik.", retryAfter: limit.retryAfter });
  }

  let bytes;
  try {
    bytes = await readBody(req);
  } catch (error) {
    return res.status(error?.tooLarge ? 413 : 400).json({ ok: false, error: error?.tooLarge ? "Potongan audio terlalu besar." : "Audio tidak bisa dibaca." });
  }
  if (bytes.length > MAX_BYTES) return res.status(413).json({ ok: false, error: "Potongan audio terlalu besar." });
  if (!looksLikeWav(bytes)) return res.status(400).json({ ok: false, error: "Audio harus berupa WAV." });

  const language = typeof req.query?.language === "string" && /^[a-z]{2,3}$/.test(req.query.language) ? req.query.language : "";

  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "audio/wav" }), "audio.wav");
  form.append("model", model);
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "word");
  form.append("timestamp_granularities[]", "segment");
  form.append("temperature", "0");
  if (language) form.append("language", language);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const upstream = await fetch(GROQ_ENDPOINT, {
      method: "POST",
      headers: { authorization: "Bearer " + key },
      body: form,
      signal: controller.signal
    });
    const json = await upstream.json().catch(() => null);

    if (!upstream.ok) {
      const wait = Number(upstream.headers.get("retry-after")) || null;
      if (upstream.status === 401) return res.status(502).json({ ok: false, code: "KEY_REJECTED", error: "GROQ_API_KEY ditolak. Periksa kuncinya di Vercel." });
      if (upstream.status === 429) {
        if (wait) res.setHeader("Retry-After", String(wait));
        return res.status(429).json({ ok: false, code: "UPSTREAM_LIMIT", error: "Batas gratis Groq tercapai" + (wait ? ". Coba lagi dalam " + wait + " detik." : ". Coba lagi nanti."), retryAfter: wait });
      }
      return res.status(502).json({ ok: false, error: json?.error?.message ? "Groq: " + String(json.error.message).slice(0, 160) : "Groq tidak bisa memproses audio ini." });
    }

    const words = (Array.isArray(json?.words) ? json.words : [])
      .map((item) => ({ text: String(item?.word ?? "").trim(), start: Number(item?.start), end: Number(item?.end) }))
      .filter((item) => item.text && Number.isFinite(item.start) && Number.isFinite(item.end));
    const segments = (Array.isArray(json?.segments) ? json.segments : [])
      .map((item) => ({ text: String(item?.text ?? "").trim(), start: Number(item?.start), end: Number(item?.end) }))
      .filter((item) => item.text && Number.isFinite(item.start) && Number.isFinite(item.end));

    return res.status(200).json({
      ok: true,
      language: typeof json?.language === "string" ? json.language : language,
      duration: Number(json?.duration) || null,
      words,
      segments
    });
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    return res.status(timedOut ? 504 : 502).json({ ok: false, error: timedOut ? "Groq terlalu lama menjawab. Coba lagi." : "Tidak dapat menghubungi Groq saat ini." });
  } finally {
    clearTimeout(timer);
  }
}
