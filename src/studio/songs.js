/* Song search and synced lyrics through /api/lyrics (LRCLIB). Nothing here touches the DOM. */

async function getJson(url, signal) {
  let response;
  try {
    response = await fetch(url, { signal, headers: { accept: "application/json" } });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new Error("Tidak bisa terhubung ke server. Cek koneksi internetmu.");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) {
    throw Object.assign(new Error(body?.error || "Layanan lirik tidak bisa dihubungi (" + response.status + ")."), { code: body?.code ?? null, status: response.status });
  }
  return body;
}

const SPOTIFY = /^(?:https?:\/\/)?(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/[A-Za-z0-9]{10,30}|spotify\.link\/\S+)/i;

export const isSpotifyLink = (text) => SPOTIFY.test(String(text || "").trim());

/** [{ id, title, artist, album, duration, synced, plain }] — songs with timed lyrics come first. */
export async function searchSongs(query, signal) {
  return (await getJson("/api/lyrics?q=" + encodeURIComponent(query), signal)).results;
}

/** One song with its LRC text in `synced` and its plain text in `plain`. */
export async function loadSong(id, signal) {
  return (await getJson("/api/lyrics?id=" + encodeURIComponent(id), signal)).song;
}

/** Reads the title and artist of a pasted Spotify track link, then returns matching songs. */
export async function fromSpotifyLink(link, signal) {
  const link2 = /^https?:\/\//i.test(link.trim()) ? link.trim() : "https://" + link.trim();
  const body = await getJson("/api/lyrics?spotify=" + encodeURIComponent(link2), signal);
  return { source: body.source, results: body.results };
}

const NOT_A_SONG = /^(original sound|suara asli|sonido original|son original|som original|originalton|оригинальный звук|original audio)/i;

/**
 * A search text from a TikTok sound's title and author. Sounds made by a creator
 * ("original sound - name") are not songs, so they give an empty text.
 */
export function queryFromSound(music) {
  const title = String(music?.title || "").replace(/\s+/g, " ").trim();
  if (!title || NOT_A_SONG.test(title)) return "";
  const author = String(music?.author || "").replace(/\s+/g, " ").trim();
  const cleaned = title.replace(/\s*[\(\[][^)\]]*(?:official|lyrics?|audio|video|remix|slowed|sped|reverb)[^)\]]*[\)\]]\s*/gi, " ").replace(/\s+/g, " ").trim();
  return [cleaned || title, author].filter(Boolean).join(" ");
}

const clock = (seconds) => {
  const whole = Math.round(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
};

/** "Alan Walker · 3:12" for a result row. */
export const songSubtitle = (song) => [song.artist, song.duration ? clock(song.duration) : ""].filter(Boolean).join(" · ");
