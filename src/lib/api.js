/* Thin wrappers around this site's own /api routes. Every failure becomes an Error with a readable message. */

function failure(response, body, fallback) {
  const retry = Number(body?.retryAfter) || Number(response.headers.get("retry-after")) || null;
  return Object.assign(new Error(body?.error || fallback), {
    code: body?.code ?? null,
    status: response.status,
    retryAfter: retry,
    quota: body?.quota ?? null
  });
}

async function readJson(response, fallback) {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) throw failure(response, body, fallback);
  return body;
}

/** Asks the server to read a TikTok link. Always sends the consent the user ticked. */
export async function resolveLink(url, { hd = true, signal } = {}) {
  let response;
  try {
    response = await fetch("/api/resolve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url, hd, rightsConsent: true }),
      signal
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new Error("Tidak bisa terhubung ke server. Cek koneksi internetmu lalu coba lagi.");
  }
  return readJson(response, "Gagal membaca link ini (" + response.status + ").");
}

/** { cloud: boolean, model } — whether Cloud transcription has a key on the server. */
export async function cloudStatus() {
  try {
    const response = await fetch("/api/transcribe", { cache: "no-store" });
    const body = await response.json();
    return { cloud: Boolean(body?.cloud), model: body?.model || null };
  } catch {
    return { cloud: false, model: null };
  }
}

/** Sends one WAV chunk to the Cloud engine. Returns { language, words, segments }. */
export async function transcribeWav(wav, { language = "", signal } = {}) {
  const query = language ? "?language=" + encodeURIComponent(language) : "";
  let response;
  try {
    response = await fetch("/api/transcribe" + query, {
      method: "POST",
      headers: { "content-type": "audio/wav" },
      body: wav,
      signal
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new Error("Tidak bisa terhubung ke server. Cek koneksi internetmu.");
  }
  return readJson(response, "Gagal memproses audio (" + response.status + ").");
}
