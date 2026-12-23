/*
 * Song search and time-synced lyrics, from LRCLIB (free, open, no account).
 *
 *   GET /api/lyrics?q=judul artis        search, returns up to 15 songs (flags only, no lyric text)
 *   GET /api/lyrics?id=123               one song with its LRC text
 *   GET /api/lyrics?spotify=<track link> reads the title (and artist) of a Spotify link, then searches
 *
 * Spotify is only used to read what a shared link is called. Spotify offers no lyrics API, and its
 * developer rules do not allow syncing its recordings to video, so nothing is taken from its audio.
 */
import { isSameSite, rateLimit } from "./_guard.js";

const LRCLIB = "https://lrclib.net/api";
const CLIENT = "Tikdown/2.0 (https://github.com/CFSTUDIO-project/Tiktok-dowlonder-)";
const TIMEOUT_MS = 9000;
const MAX_TEXT = 80_000;

class Upstream extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

async function fetchText(url, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers: { accept: "application/json,text/html", ...headers }, signal: controller.signal });
    const body = await response.text();
    return { status: response.status, body };
  } catch (error) {
    throw new Upstream(error?.name === "AbortError" ? "Layanan lirik terlalu lama menjawab. Coba lagi." : "Layanan lirik tidak bisa dihubungi sekarang.", 504);
  } finally {
    clearTimeout(timer);
  }
}

const lrclibHeaders = { "user-agent": CLIENT, "lrclib-client": CLIENT };

async function lrclib(path, params) {
  const url = new URL(LRCLIB + path);
  for (const [key, value] of Object.entries(params || {})) if (value) url.searchParams.set(key, value);
  const { status, body } = await fetchText(url, lrclibHeaders);
  if (status === 404) return null;
  if (status === 429) throw new Upstream("Layanan lirik sedang ramai. Coba lagi sebentar.", 429);
  if (status < 200 || status >= 300) throw new Upstream("Layanan lirik sedang bermasalah.");
  try {
    return JSON.parse(body);
  } catch {
    throw new Upstream("Layanan lirik membalas dengan data yang tidak bisa dibaca.");
  }
}

const clean = (value, max = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function shape(item) {
  return {
    id: Number(item?.id) || 0,
    title: clean(item?.trackName || item?.name),
    artist: clean(item?.artistName),
    album: clean(item?.albumName),
    duration: Number(item?.duration) || 0,
    instrumental: Boolean(item?.instrumental),
    synced: typeof item?.syncedLyrics === "string" && item.syncedLyrics.trim().length > 0,
    plain: typeof item?.plainLyrics === "string" && item.plainLyrics.trim().length > 0
  };
}

const sameSong = (song) => (song.title + "|" + song.artist).toLowerCase().replace(/[^\p{L}\p{N}|]+/gu, "");

/**
 * Synced songs first, instrumentals and empty records removed. Uploads of one title and artist
 * within two seconds of each other are one entry. Other lengths stay separate, because a music
 * video and the single are timed differently: at most three per song, the length most uploads
 * agree on first. When the wanted length is known (`seconds`), versions that match it lead.
 */
function tidy(list, seconds = 0) {
  const songs = (Array.isArray(list) ? list : [])
    .map(shape)
    .filter((song) => song.id && song.title && !song.instrumental && (song.synced || song.plain));
  const fits = (song) => Boolean(seconds) && Math.abs(song.duration - seconds) <= 3;

  const groups = new Map();
  for (const song of [...songs.filter((song) => song.synced), ...songs.filter((song) => !song.synced)]) {
    const key = sameSong(song);
    const versions = groups.get(key) || [];
    groups.set(key, versions);
    const same = versions.find((version) => Math.abs(version.song.duration - song.duration) <= 2);
    if (same) same.uploads += 1;
    else versions.push({ song, uploads: 1 });
  }

  return [...groups.values()]
    .flatMap((versions) => versions
      .sort((a, b) => b.song.synced - a.song.synced || fits(b.song) - fits(a.song) || b.uploads - a.uploads)
      .slice(0, 3)
      .map((version) => version.song))
    .sort((a, b) => b.synced - a.synced || fits(b) - fits(a))
    .slice(0, 15);
}

async function search(params, seconds) {
  return tidy(await lrclib("/search", params), seconds);
}

/* ---------- Spotify link ---------- */

function spotifyLink(value) {
  try {
    const url = new URL(String(value).trim());
    if (url.protocol !== "https:") return null;
    const host = url.hostname.toLowerCase();
    if (host === "spotify.link") return url;
    if (host === "open.spotify.com" && /^\/(?:intl-[a-z-]+\/)?track\/[A-Za-z0-9]{10,30}/.test(url.pathname)) return url;
  } catch {
    // not a URL
  }
  return null;
}

/** The object that lists a track's artists also carries its length, in milliseconds. */
function findTrack(node, depth = 0) {
  if (!node || typeof node !== "object" || depth > 9) return null;
  if (Array.isArray(node.artists) && node.artists.length && node.artists.every((artist) => artist && typeof artist.name === "string")) {
    const length = Number(node.duration);
    return { artists: node.artists.map((artist) => clean(artist.name, 80)), seconds: length > 1000 ? length / 1000 : 0 };
  }
  for (const value of Object.values(node)) {
    const found = findTrack(value, depth + 1);
    if (found) return found;
  }
  return null;
}

/** Best effort, from the public embed page of a track. Empty when it cannot be read. */
async function spotifyTrack(trackId) {
  try {
    const { status, body } = await fetchText("https://open.spotify.com/embed/track/" + trackId, { "user-agent": "Mozilla/5.0 (compatible; TikdownLinkPreview/2.0)" });
    if (status === 200) {
      const data = body.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      const found = data ? findTrack(JSON.parse(data[1])) : null;
      if (found) return found;
      const loose = body.match(/"artists":\s*\[\s*\{[^{}]*?"name":\s*"((?:[^"\\]|\\.)*)"/);
      if (loose) return { artists: [clean(JSON.parse('"' + loose[1] + '"'), 80)], seconds: 0 };
    }
  } catch {
    // fall through
  }
  return { artists: [], seconds: 0 };
}

async function fromSpotify(link) {
  const { status, body } = await fetchText("https://open.spotify.com/oembed?url=" + encodeURIComponent(link.href));
  if (status !== 200) throw new Upstream("Spotify tidak mau membuka link itu. Pastikan itu link lagu, atau ketik judulnya.", 404);
  let info;
  try {
    info = JSON.parse(body);
  } catch {
    throw new Upstream("Spotify membalas dengan data yang tidak bisa dibaca.");
  }
  const id = String(info?.html || "").match(/\/embed\/track\/([A-Za-z0-9]+)/)?.[1];
  if (!id) throw new Upstream("Link itu bukan lagu. Tempel link lagu (open.spotify.com/track/…).", 400);

  const title = clean(info.title, 120);
  const { artists, seconds } = await spotifyTrack(id);
  const firstArtist = artists[0] || "";
  const cover = typeof info.thumbnail_url === "string" && /^https:\/\/[a-z0-9.-]*(scdn\.co|spotifycdn\.com)\//i.test(info.thumbnail_url) ? info.thumbnail_url : "";

  let results = [];
  if (firstArtist) results = await search({ track_name: title, artist_name: firstArtist }, seconds);
  if (!results.length) results = await search({ q: [title, firstArtist].filter(Boolean).join(" ") }, seconds);
  if (!results.length && firstArtist) results = await search({ q: title }, seconds);
  return { source: { title, artist: artists.join(", "), cover }, results };
}

/* ---------- handler ---------- */

export default async function handler(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");

  const fail = (status, error, code) => {
    res.setHeader("Cache-Control", "no-store");
    return res.status(status).json({ ok: false, code, error });
  };

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return fail(405, "Metode tidak diizinkan.", "METHOD");
  }
  if (!isSameSite(req)) return fail(403, "Permintaan dari situs lain tidak diizinkan.", "FORBIDDEN_ORIGIN");
  const limit = rateLimit(req, "lyrics", 60);
  if (!limit.ok) {
    res.setHeader("Retry-After", String(limit.retryAfter));
    return fail(429, "Terlalu banyak permintaan. Coba lagi dalam " + limit.retryAfter + " detik.", "RATE_LIMITED");
  }

  const query = req.query || {};
  try {
    if (query.id !== undefined) {
      const id = Number(query.id);
      if (!Number.isInteger(id) || id <= 0) return fail(400, "ID lagu tidak valid.", "BAD_ID");
      const item = await lrclib("/get/" + id);
      if (!item) return fail(404, "Lagu itu tidak ditemukan.", "NOT_FOUND");
      const song = shape(item);
      res.setHeader("Cache-Control", "public, max-age=600, s-maxage=86400, stale-while-revalidate=604800");
      return res.status(200).json({
        ok: true,
        song: {
          ...song,
          synced: typeof item.syncedLyrics === "string" ? item.syncedLyrics.slice(0, MAX_TEXT) : "",
          plain: typeof item.plainLyrics === "string" ? item.plainLyrics.slice(0, MAX_TEXT) : ""
        }
      });
    }

    if (query.spotify !== undefined) {
      const link = spotifyLink(query.spotify);
      if (!link) return fail(400, "Tempel link lagu Spotify (open.spotify.com/track/…).", "BAD_SPOTIFY_LINK");
      const found = await fromSpotify(link);
      res.setHeader("Cache-Control", "public, max-age=60, s-maxage=900, stale-while-revalidate=3600");
      return res.status(200).json({ ok: true, ...found });
    }

    const q = clean(query.q, 120);
    if (q.length < 2) return fail(400, "Ketik judul lagu, atau judul dan nama artis.", "SHORT_QUERY");
    const results = await search({ q });
    res.setHeader("Cache-Control", "public, max-age=60, s-maxage=600, stale-while-revalidate=3600");
    return res.status(200).json({ ok: true, results });
  } catch (error) {
    if (error instanceof Upstream) return fail(error.status, error.message, "UPSTREAM");
    return fail(500, "Terjadi kesalahan saat mencari lirik.", "INTERNAL");
  }
}
