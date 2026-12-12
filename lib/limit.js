import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

const DAILY_LIMIT = 10;
const DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;
const IP_BURST_LIMIT = 8;
const IP_WINDOW_MS = 60 * 1000;
const COOKIE_NAME = "td_vid";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

const LIMIT_SCRIPT = `
local now = tonumber(ARGV[1])
local dayWindow = tonumber(ARGV[2])
local dailyLimit = tonumber(ARGV[3])
local minuteWindow = tonumber(ARGV[4])
local ipLimit = tonumber(ARGV[5])
local mode = ARGV[6]
local member = ARGV[7]

local function readWindow(key, window)
  redis.call("ZREMRANGEBYSCORE", key, "-inf", now - window)
  local count = redis.call("ZCARD", key)
  local first = redis.call("ZRANGE", key, 0, 0, "WITHSCORES")
  local oldest = 0
  if first[2] then oldest = tonumber(first[2]) end
  return count, oldest
end

local userUsed, userOldest = readWindow(KEYS[1], dayWindow)
local ipUsed, ipOldest = readWindow(KEYS[2], minuteWindow)
local userReset = 0
local ipReset = 0
if userOldest > 0 then userReset = userOldest + dayWindow end
if ipOldest > 0 then ipReset = ipOldest + minuteWindow end

if mode == "status" then
  return {1, userUsed, dailyLimit, userReset, 0, ipUsed, ipReset}
end

if ipUsed >= ipLimit then
  return {0, userUsed, dailyLimit, userReset, 1, ipUsed, ipReset}
end

if userUsed >= dailyLimit then
  return {0, userUsed, dailyLimit, userReset, 2, ipUsed, ipReset}
end

redis.call("ZADD", KEYS[1], now, member)
redis.call("ZADD", KEYS[2], now, member)
redis.call("EXPIRE", KEYS[1], math.ceil(dayWindow / 1000) + 60)
redis.call("EXPIRE", KEYS[2], math.ceil(minuteWindow / 1000) + 60)

userUsed = userUsed + 1
local firstAfter = redis.call("ZRANGE", KEYS[1], 0, 0, "WITHSCORES")
userReset = 0
if firstAfter[2] then userReset = tonumber(firstAfter[2]) + dayWindow end

return {1, userUsed, dailyLimit, userReset, 0, ipUsed + 1, 0}
`;

function getRedisConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
  if (!url || !token) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
    return { url: parsed.origin, token };
  } catch {
    return null;
  }
}

function getSigningSecret() {
  return process.env.TIKDOWN_ID_SECRET || process.env.TIKWM_API_KEY || "";
}

function signVisitorId(id, secret) {
  return createHmac("sha256", secret).update(id).digest("hex");
}

function safeEqualHex(a, b) {
  if (!/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

function getCookie(req, name) {
  const header = typeof req.headers.cookie === "string" ? req.headers.cookie : "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      try { return decodeURIComponent(part.slice(index + 1).trim()); } catch { return ""; }
    }
  }
  return "";
}

function getVisitorId(req, res, secret) {
  const stored = getCookie(req, COOKIE_NAME);
  const separator = stored.lastIndexOf(".");
  if (separator > 0) {
    const id = stored.slice(0, separator);
    const signature = stored.slice(separator + 1);
    if (/^[A-Za-z0-9_-]{24,64}$/.test(id) && safeEqualHex(signature, signVisitorId(id, secret))) {
      return id;
    }
  }

  const id = randomBytes(24).toString("base64url");
  const value = id + "." + signVisitorId(id, secret);
  res.setHeader(
    "Set-Cookie",
    COOKIE_NAME + "=" + encodeURIComponent(value) +
    "; Max-Age=" + COOKIE_MAX_AGE +
    "; Path=/; HttpOnly; Secure; SameSite=Lax"
  );
  return id;
}

function getClientIp(req) {
  const forwarded = typeof req.headers["x-forwarded-for"] === "string"
    ? req.headers["x-forwarded-for"].split(",")[0].trim()
    : "";
  const realIp = typeof req.headers["x-real-ip"] === "string" ? req.headers["x-real-ip"].trim() : "";
  const socketIp = req.socket?.remoteAddress || "";
  for (const candidate of [forwarded, realIp, socketIp]) {
    const normalized = candidate.replace(/^::ffff:/i, "");
    if (isIP(normalized)) return normalized;
  }
  return "unknown";
}

async function evalLimitScript(keys, args) {
  const config = getRedisConfig();
  if (!config) {
    const error = new Error("Persistent request protection is not configured.");
    error.code = "LIMITER_UNAVAILABLE";
    throw error;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + config.token,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify(["EVAL", LIMIT_SCRIPT, String(keys.length), ...keys, ...args]),
      signal: controller.signal,
      cache: "no-store"
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload || payload.error || !Array.isArray(payload.result)) {
      const error = new Error("Persistent request protection is unavailable.");
      error.code = "LIMITER_UNAVAILABLE";
      throw error;
    }
    return payload.result;
  } catch (cause) {
    const error = new Error("Persistent request protection is unavailable.");
    error.code = "LIMITER_UNAVAILABLE";
    error.cause = cause;
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function makeLimitState(values) {
  const allowed = Number(values[0]) === 1;
  const used = Number(values[1]) || 0;
  const limit = Number(values[2]) || DAILY_LIMIT;
  const resetAt = Number(values[3]) || null;
  const reason = Number(values[4]) || 0;
  const ipUsed = Number(values[5]) || 0;
  const ipResetAt = Number(values[6]) || null;
  return {
    allowed,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    resetAt,
    reason: reason === 1 ? "IP_RATE_LIMIT" : reason === 2 ? "USER_DAILY_LIMIT" : null,
    ipUsed,
    ipResetAt
  };
}

export function isSameOriginRequest(req) {
  const origin = req.headers.origin;
  if (!origin) return true;

  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  const originHost = parsedOrigin.hostname.toLowerCase();
  if (parsedOrigin.protocol !== "https:" && originHost !== "localhost") return false;

  const headerHosts = [
    req.headers["x-forwarded-host"],
    req.headers.host,
    process.env.VERCEL_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.TIKDOWN_PUBLIC_HOST,
    "tiktok-dowlonde.vercel.app",
    "tiktok-downloader.vercel.app"
  ];

  const trustedHosts = new Set(
    headerHosts.flatMap(value => String(value || "").split(",")).map(value => {
      const candidate = value.trim().toLowerCase();
      if (!candidate) return "";
      try {
        return new URL(candidate.includes("://") ? candidate : "https://" + candidate).hostname.toLowerCase();
      } catch {
        return candidate.split("/")[0].split(":")[0];
      }
    }).filter(Boolean)
  );

  // Allow this project's own Vercel preview deployments, not arbitrary Vercel sites.
  const isProjectDeployment =
    originHost === "tiktok-downloader.vercel.app" ||
    (originHost.startsWith("tiktok-downloader-") && originHost.endsWith(".vercel.app"));

  return trustedHosts.has(originHost) || isProjectDeployment;
}

export async function getLimitState(req, res, mode = "status") {
  const secret = getSigningSecret();
  if (!secret) {
    const error = new Error("Visitor identity signing is not configured.");
    error.code = "LIMITER_UNAVAILABLE";
    throw error;
  }

  const visitorId = getVisitorId(req, res, secret);
  const ip = getClientIp(req);
  const userHash = createHmac("sha256", secret).update("visitor:" + visitorId).digest("hex");
  const ipHash = createHmac("sha256", secret).update("ip:" + ip).digest("hex");
  const now = Date.now();
  const member = now + ":" + randomBytes(12).toString("hex");
  const values = await evalLimitScript(
    ["tikdown:visitor:" + userHash, "tikdown:ip:" + ipHash],
    [String(now), String(DAILY_WINDOW_MS), String(DAILY_LIMIT), String(IP_WINDOW_MS), String(IP_BURST_LIMIT), mode, member]
  );
  return makeLimitState(values);
}

export async function consumeRequestLimit(req, res) {
  return getLimitState(req, res, "consume");
}
