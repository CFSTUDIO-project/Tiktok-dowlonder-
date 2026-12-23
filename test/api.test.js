import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import resolve from "../api/resolve.js";
import transcribe from "../api/transcribe.js";
import media from "../api/media.js";
import { resetRateLimits } from "../api/_guard.js";
import { normalizeVideo, safeMediaUrl, isTikTokUrl } from "../api/_tikwm.js";

const realFetch = globalThis.fetch;
const realKeys = { tikwm: process.env.TIKWM_API_KEY, groq: process.env.GROQ_API_KEY };
let calls = [];

function makeRes() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { this.ended = true; return this; }
  };
}
const request = (over = {}) => ({
  method: "POST", headers: { host: "tikdown.test", "x-forwarded-for": "1.2.3." + Math.floor(Math.random() * 250) }, query: {},
  body: { url: "https://www.tiktok.com/@a/video/1", hd: true, rightsConsent: true }, ...over
});
const reply = (payload, init = {}) => new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" }, ...init });
const video = (over = {}) => ({
  id: "123", title: "Judul #seru", duration: 12, size: 1000, hd_size: 4000, create_time: 1700000000, region: "ID",
  play: "/video/media/play/123.mp4", hdplay: "https://v16m.tiktokcdn.com/hd.mp4", wmplay: "", music: "https://sf16.tiktokcdn.com/m.mp3",
  cover: "https://p16.tiktokcdn.com/c.jpeg", play_count: 10, digg_count: 5, comment_count: 1, share_count: 2, collect_count: 3, download_count: 4,
  author: { nickname: "Dia", unique_id: "dia", avatar: "https://p16.tiktokcdn.com/a.jpeg" }, music_info: { title: "Lagu", author: "Penyanyi" }, ...over
});

beforeEach(() => { calls = []; resetRateLimits(); delete process.env.TIKWM_API_KEY; delete process.env.GROQ_API_KEY; });
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [name, key] of [["tikwm", "TIKWM_API_KEY"], ["groq", "GROQ_API_KEY"]]) {
    if (realKeys[name] === undefined) delete process.env[key]; else process.env[key] = realKeys[name];
  }
});

test("helpers: only TikTok hosts and known media hosts pass", () => {
  assert.equal(isTikTokUrl("https://vt.tiktok.com/abc"), true);
  assert.equal(isTikTokUrl("http://vt.tiktok.com/abc"), false);
  assert.equal(isTikTokUrl("https://tiktok.com.evil.io/x"), false);
  assert.equal(safeMediaUrl("/video/media/play/1.mp4"), "https://www.tikwm.com/video/media/play/1.mp4");
  assert.equal(safeMediaUrl("http://v16.tiktokcdn.com/a.mp4"), "https://v16.tiktokcdn.com/a.mp4");
  assert.equal(safeMediaUrl("https://evil.example/a.mp4"), null);
  assert.equal(safeMediaUrl("https://tiktokcdn.com.evil.example/a.mp4"), null);
  assert.equal(safeMediaUrl("javascript:alert(1)"), null);
  assert.equal(normalizeVideo({ play: "https://evil.example/a.mp4" }), null);
});

test("resolve: guards come first", async () => {
  let res = makeRes(); await resolve(request({ method: "GET" }), res); assert.equal(res.statusCode, 405);
  res = makeRes(); await resolve(request({ headers: { host: "tikdown.test", origin: "https://evil.example" } }), res); assert.equal(res.statusCode, 403);
  res = makeRes(); await resolve(request({ headers: { host: "tikdown.test", "sec-fetch-site": "cross-site" } }), res); assert.equal(res.statusCode, 403);
  res = makeRes(); await resolve(request({ body: { url: "https://evil.example/x", rightsConsent: true } }), res); assert.equal(res.statusCode, 400);
  res = makeRes(); await resolve(request({ body: { url: "https://www.tiktok.com/@a/video/1", rightsConsent: false } }), res);
  assert.equal(res.statusCode, 400); assert.equal(res.body.code, "CONSENT_REQUIRED");
  res = makeRes(); await resolve(request({ headers: { host: "tikdown.test", origin: "https://tikdown.test" } }), res);
  assert.notEqual(res.statusCode, 403, "same-origin requests are allowed");
});

test("resolve: rate limit answers 429 with Retry-After", async () => {
  globalThis.fetch = async () => reply({ code: 0, data: video() });
  const headers = { host: "tikdown.test", "x-forwarded-for": "9.9.9.9" };
  let last;
  for (let i = 0; i < 41; i += 1) { last = makeRes(); await resolve(request({ headers }), last); }
  assert.equal(last.statusCode, 429);
  assert.ok(Number(last.headers["retry-after"]) >= 1);
});

test("resolve: free endpoint without a key, relative URLs become https", async () => {
  globalThis.fetch = async (url) => { calls.push(String(url)); return reply({ code: 0, msg: "success", processed_time: 0.4, data: video() }); };
  const res = makeRes(); await resolve(request(), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.source, "gratis");
  assert.equal(res.body.data.media.standard, "https://www.tikwm.com/video/media/play/123.mp4");
  assert.equal(res.body.data.stats.likes, 5);
  assert.equal(res.body.data.createdAt, 1700000000);
  assert.ok(calls[0].startsWith("https://www.tikwm.com/api/") && calls[0].includes("hd=1"));
});

test("resolve: paid key succeeds and reports quota", async () => {
  process.env.TIKWM_API_KEY = "secret-key";
  let seenHeaders;
  globalThis.fetch = async (url, init) => {
    seenHeaders = init.headers;
    return reply({ code: 0, data: video() }, { headers: { "content-type": "application/json", "x-ratelimit-quota-limit": "1000", "x-ratelimit-quota-remaining": "990" } });
  };
  const res = makeRes(); await resolve(request(), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.source, "kunci API");
  assert.equal(res.body.quota.periodRemaining, 990);
  assert.equal(seenHeaders["x-tikwmapi-key"], "secret-key");
  assert.ok(!JSON.stringify(res.body).includes("secret-key"));
});

test("resolve: rejected key or empty quota falls back to the free endpoint", async () => {
  process.env.TIKWM_API_KEY = "bad";
  for (const paidAnswer of [{ code: 10401, msg: "bad key" }, { code: 10430, msg: "quota" }]) {
    resetRateLimits();
    globalThis.fetch = async (url) => String(url).startsWith("https://api.tikwmapi.com") ? reply(paidAnswer, { status: 200 }) : reply({ code: 0, data: video() });
    const res = makeRes(); await resolve(request(), res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.source, "gratis");
    assert.ok(res.body.fallbackReason.length > 5);
  }
});

test("resolve: a bad link is reported, not retried on the free endpoint", async () => {
  process.env.TIKWM_API_KEY = "k";
  globalThis.fetch = async (url) => { calls.push(String(url)); return reply({ code: -1, msg: "Url parsing is failed! Please check url." }); };
  const res = makeRes(); await resolve(request(), res);
  assert.equal(res.statusCode, 502);
  assert.match(res.body.error, /publik/);
  assert.equal(calls.length, 1);
});

test("resolve: free endpoint 1-per-second limit is retried once", async () => {
  let n = 0;
  globalThis.fetch = async () => (++n === 1 ? reply({ code: -1, msg: "Free Api Limit: 1 request/second." }) : reply({ code: 0, data: video() }));
  const res = makeRes(); await resolve(request(), res);
  assert.equal(res.statusCode, 200);
  assert.equal(n, 2);
});

test("resolve: media on unknown hosts is dropped", async () => {
  globalThis.fetch = async () => reply({ code: 0, data: video({ play: "https://evil.example/a.mp4", hdplay: "", music: "", cover: "https://evil.example/c.jpg" }) });
  const res = makeRes(); await resolve(request(), res);
  assert.equal(res.statusCode, 404);
});

test("transcribe: GET shows whether cloud mode is on", async () => {
  let res = makeRes(); await transcribe({ method: "GET", headers: {}, query: {} }, res);
  assert.deepEqual(res.body, { ok: true, cloud: false, model: null });
  process.env.GROQ_API_KEY = "g";
  res = makeRes(); await transcribe({ method: "GET", headers: {}, query: {} }, res);
  assert.equal(res.body.cloud, true);
});

function wavBody(extra = 100) {
  const body = Buffer.alloc(44 + extra);
  body.write("RIFF", 0, "latin1"); body.write("WAVE", 8, "latin1");
  return body;
}

test("transcribe: validates, forwards to Groq and maps words", async () => {
  const post = (over) => ({ method: "POST", headers: { host: "tikdown.test", "x-forwarded-for": "5.5.5.5" }, query: { language: "id" }, body: wavBody(), ...over });
  let res = makeRes(); await transcribe(post(), res);
  assert.equal(res.statusCode, 503, "no key");

  process.env.GROQ_API_KEY = "g-secret";
  res = makeRes(); await transcribe(post({ body: Buffer.from("not a wav file at all, just some bytes here, long enough to pass the size check....") }), res);
  assert.equal(res.statusCode, 400);
  res = makeRes(); await transcribe(post({ headers: { host: "tikdown.test", origin: "https://evil.example" } }), res);
  assert.equal(res.statusCode, 403);

  let sent;
  globalThis.fetch = async (url, init) => {
    sent = { url: String(url), auth: init.headers.authorization, fields: [...init.body.entries()].map(([k, v]) => [k, typeof v === "string" ? v : "file"]) };
    return reply({ language: "indonesian", duration: 5, words: [{ word: " Halo", start: 0.1, end: 0.5 }, { word: "", start: 1, end: 2 }, { word: "dunia", start: 0.6, end: 1 }], segments: [{ text: " Halo dunia", start: 0.1, end: 1 }] });
  };
  res = makeRes(); await transcribe(post(), res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.words.map((w) => w.text), ["Halo", "dunia"]);
  assert.equal(sent.url, "https://api.groq.com/openai/v1/audio/transcriptions");
  assert.equal(sent.auth, "Bearer g-secret");
  assert.ok(sent.fields.some(([k, v]) => k === "language" && v === "id"));
  assert.ok(sent.fields.filter(([k]) => k === "timestamp_granularities[]").length === 2);
  assert.ok(!JSON.stringify(res.body).includes("g-secret"));
});

test("transcribe: upstream limit and bad key are explained", async () => {
  process.env.GROQ_API_KEY = "g";
  const post = () => ({ method: "POST", headers: { host: "tikdown.test", "x-forwarded-for": "6.6.6.6" }, query: {}, body: wavBody() });
  globalThis.fetch = async () => reply({ error: { message: "rate" } }, { status: 429, headers: { "content-type": "application/json", "retry-after": "12" } });
  let res = makeRes(); await transcribe(post(), res);
  assert.equal(res.statusCode, 429); assert.equal(res.headers["retry-after"], "12"); assert.match(res.body.error, /12 detik/);
  globalThis.fetch = async () => reply({ error: { message: "bad" } }, { status: 401 });
  res = makeRes(); await transcribe(post(), res);
  assert.equal(res.body.code, "KEY_REJECTED");
});

test("media proxy: refuses other sites and unknown hosts", async () => {
  let res = makeRes(); await media({ method: "GET", headers: { host: "tikdown.test", "sec-fetch-site": "cross-site" }, query: { url: "https://v16.tiktokcdn.com/a.mp4" } }, res);
  assert.equal(res.statusCode, 403);
  res = makeRes(); await media({ method: "GET", headers: { host: "tikdown.test" }, query: { url: "https://evil.example/a.mp4" } }, res);
  assert.equal(res.statusCode, 400);
  res = makeRes(); await media({ method: "POST", headers: { host: "tikdown.test" }, query: {} }, Object.assign(res, { end() { return this; } }));
  assert.equal(res.statusCode, 405);
});
