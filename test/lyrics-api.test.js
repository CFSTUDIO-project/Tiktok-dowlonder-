import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import lyrics from "../api/lyrics.js";
import { resetRateLimits } from "../api/_guard.js";

const realFetch = globalThis.fetch;
let calls = [];

function makeRes() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}
const request = (query, over = {}) => ({
  method: "GET", headers: { host: "tikdown.test", "x-forwarded-for": "5.5.5." + Math.floor(Math.random() * 250) }, query, ...over
});
const json = (payload, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });

const record = (id, title, artist, over = {}) => ({
  id, trackName: title, artistName: artist, albumName: "Album", duration: 200, instrumental: false,
  plainLyrics: "la la", syncedLyrics: "[00:01.00]la la", ...over
});

beforeEach(() => { calls = []; resetRateLimits(); });
afterEach(() => { globalThis.fetch = realFetch; });

test("search: asks LRCLIB with an identifying header and returns flags, not lyric text", async () => {
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers });
    return json([record(1, "On My Way", "Alan Walker"), record(2, "On My Way", "Alan Walker", { id: 2 }), record(3, "On My Way", "Cover Band", { syncedLyrics: "", plainLyrics: "x" }), record(4, "Hum", "X", { instrumental: true })]);
  };
  const res = makeRes();
  await lyrics(request({ q: "  on my   way " }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(new URL(calls[0].url).searchParams.get("q"), "on my way");
  assert.match(calls[0].headers["user-agent"], /Tikdown/);
  assert.deepEqual(res.body.results.map((song) => [song.id, song.synced]), [[1, true], [3, false]]);
  assert.equal(res.body.results[0].plainLyrics, undefined);
  assert.equal(res.body.results[0].syncedLyrics, undefined);
  assert.match(res.headers["cache-control"], /s-maxage/);
});

test("search: validates, guards and rate limits", async () => {
  let res = makeRes(); await lyrics(request({ q: "a" }), res); assert.equal(res.statusCode, 400);
  res = makeRes(); await lyrics(request({}), res); assert.equal(res.statusCode, 400);
  res = makeRes(); await lyrics(request({ q: "abc" }, { method: "POST" }), res); assert.equal(res.statusCode, 405);
  res = makeRes(); await lyrics(request({ q: "abc" }, { headers: { host: "tikdown.test", origin: "https://evil.example" } }), res); assert.equal(res.statusCode, 403);
  globalThis.fetch = async () => json([]);
  const headers = { host: "tikdown.test", "x-forwarded-for": "8.8.8.8" };
  let last;
  for (let i = 0; i < 61; i += 1) { last = makeRes(); await lyrics(request({ q: "abc" }, { headers }), last); }
  assert.equal(last.statusCode, 429);
  assert.ok(Number(last.headers["retry-after"]) >= 1);
});

test("search: upstream trouble becomes a friendly error", async () => {
  globalThis.fetch = async () => { throw new Error("boom"); };
  let res = makeRes(); await lyrics(request({ q: "abc" }), res);
  assert.equal(res.statusCode, 504); assert.equal(res.body.ok, false);
  globalThis.fetch = async () => new Response("nope", { status: 500 });
  res = makeRes(); await lyrics(request({ q: "abc" }), res); assert.equal(res.statusCode, 502);
  globalThis.fetch = async () => new Response("<html>", { status: 200 });
  res = makeRes(); await lyrics(request({ q: "abc" }), res); assert.equal(res.statusCode, 502);
});

test("id: returns the LRC text, 404 when LRCLIB has none, rejects junk ids", async () => {
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return String(url).endsWith("/get/7") ? json(record(7, "Song", "Singer", { syncedLyrics: "[00:01.00]hi" })) : json({ code: 404 }, 404);
  };
  let res = makeRes(); await lyrics(request({ id: "7" }), res);
  assert.equal(res.statusCode, 200); assert.equal(res.body.song.synced, "[00:01.00]hi"); assert.equal(res.body.song.title, "Song");
  res = makeRes(); await lyrics(request({ id: "8" }), res); assert.equal(res.statusCode, 404);
  for (const bad of ["abc", "-1", "1.5", "0"]) { res = makeRes(); await lyrics(request({ id: bad }), res); assert.equal(res.statusCode, 400, bad); }
  assert.ok(calls.every((url) => url.startsWith("https://lrclib.net/api/get/")));
});

test("search: different lengths of one song stay apart, the most common first", async () => {
  globalThis.fetch = async () => json([
    record(1, "Lights", "Band", { duration: 263 }),
    record(2, "Lights", "Band", { duration: 200 }),
    record(3, "Lights", "Band", { duration: 201 }),
    record(4, "Lights", "Band", { duration: 90 }),
    record(5, "Lights", "Band", { duration: 150 })
  ]);
  const res = makeRes(); await lyrics(request({ q: "lights" }), res);
  assert.deepEqual(res.body.results.map((song) => song.id), [2, 1, 4]);
});

const SPOTIFY_ID = "0VjIjW4GlUZAMYd2vXMi3b";
const oembed = { title: "Blinding Lights", thumbnail_url: "https://i.scdn.co/image/abc", html: '<iframe src="https://open.spotify.com/embed/track/' + SPOTIFY_ID + '?utm_source=oembed"></iframe>' };
const embedPage = '<html><script id="__NEXT_DATA__" type="application/json">' + JSON.stringify({ props: { pageProps: { state: { data: { entity: { name: "Blinding Lights", artists: [{ name: "The Weeknd" }] } } } } } }) + "</script></html>";

test("spotify link: reads title and artist, then searches LRCLIB by both", async () => {
  globalThis.fetch = async (url) => {
    const text = String(url);
    calls.push(text);
    if (text.startsWith("https://open.spotify.com/oembed")) return json(oembed);
    if (text.startsWith("https://open.spotify.com/embed/track/")) return new Response(embedPage, { status: 200 });
    if (text.startsWith("https://lrclib.net/api/search")) return json([record(9, "Blinding Lights", "The Weeknd")]);
    throw new Error("unexpected " + text);
  };
  const res = makeRes();
  await lyrics(request({ spotify: "https://open.spotify.com/track/" + SPOTIFY_ID + "?si=xyz" }), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.source, { title: "Blinding Lights", artist: "The Weeknd", cover: "https://i.scdn.co/image/abc" });
  assert.equal(res.body.results[0].id, 9);
  const searchCall = new URL(calls.find((url) => url.includes("lrclib.net/api/search")));
  assert.equal(searchCall.searchParams.get("track_name"), "Blinding Lights");
  assert.equal(searchCall.searchParams.get("artist_name"), "The Weeknd");
});

test("spotify link: the version as long as the Spotify track comes first", async () => {
  const page = embedPage.replace('"name":"Blinding Lights",', '"name":"Blinding Lights","duration":200040,');
  assert.notEqual(page, embedPage);
  globalThis.fetch = async (url) => {
    const text = String(url);
    if (text.startsWith("https://open.spotify.com/oembed")) return json(oembed);
    if (text.startsWith("https://open.spotify.com/embed/track/")) return new Response(page, { status: 200 });
    return json([
      record(1, "Blinding Lights", "The Weeknd", { duration: 263 }),
      record(2, "Blinding Lights", "The Weeknd", { duration: 262 }),
      record(3, "Blinding Lights", "The Weeknd", { duration: 200 }),
      record(4, "Blinding Lights (Remix)", "The Weeknd", { duration: 201 })
    ]);
  };
  const res = makeRes();
  await lyrics(request({ spotify: "https://open.spotify.com/track/" + SPOTIFY_ID }), res);
  assert.deepEqual(res.body.results.map((song) => song.id), [3, 4, 1]);
});

test("spotify link: still works when the artist cannot be read", async () => {
  globalThis.fetch = async (url) => {
    const text = String(url);
    if (text.startsWith("https://open.spotify.com/oembed")) return json(oembed);
    if (text.startsWith("https://open.spotify.com/embed/track/")) return new Response("blocked", { status: 403 });
    return json([record(9, "Blinding Lights", "The Weeknd")]);
  };
  const res = makeRes();
  await lyrics(request({ spotify: "https://open.spotify.com/intl-id/track/" + SPOTIFY_ID }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.source.artist, "");
  assert.equal(res.body.results.length, 1);
});

test("spotify link: only track links on Spotify hosts are fetched", async () => {
  globalThis.fetch = async (url) => { calls.push(String(url)); return json(oembed); };
  for (const bad of [
    "https://evil.example/track/abc", "http://open.spotify.com/track/" + SPOTIFY_ID, "https://open.spotify.com.evil.io/track/" + SPOTIFY_ID,
    "https://open.spotify.com/album/" + SPOTIFY_ID, "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M", "not a url", "file:///etc/passwd"
  ]) {
    const res = makeRes(); await lyrics(request({ spotify: bad }), res);
    assert.equal(res.statusCode, 400, bad);
  }
  assert.equal(calls.length, 0, "nothing was fetched for rejected links");
});

test("spotify link: an embed that is not a track is refused", async () => {
  globalThis.fetch = async () => json({ title: "Some Show", html: '<iframe src="https://open.spotify.com/embed/show/abc"></iframe>' });
  const res = makeRes();
  await lyrics(request({ spotify: "https://spotify.link/AbCdEf" }), res);
  assert.equal(res.statusCode, 400);
});
