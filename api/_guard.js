/*
 * Shared guards for the public API routes. The leading underscore keeps Vercel
 * from publishing this file as its own route.
 */
const buckets = new Map();

export function clientKey(req) {
  const forwarded = req.headers["x-forwarded-for"];
  const first = typeof forwarded === "string" ? forwarded.split(",")[0].trim() : "";
  return first || String(req.headers["x-real-ip"] || "") || req.socket?.remoteAddress || "unknown";
}

/**
 * Keeps browsers on other websites from using these endpoints through a visitor's browser.
 * Requests that carry no Origin (curl, same-site navigation) pass; the rate limit covers those.
 */
export function isSameSite(req) {
  if (req.headers["sec-fetch-site"] === "cross-site") return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host.toLowerCase() === String(req.headers.host || "").toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Best-effort limit kept in the memory of one function instance. It slows abuse down,
 * it is not a hard guarantee across instances.
 */
export function rateLimit(req, scope, limit, windowMs = 60_000) {
  const now = Date.now();
  const key = scope + ":" + clientKey(req);
  let bucket = buckets.get(key);
  if (!bucket || bucket.reset <= now) {
    bucket = { count: 0, reset: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  if (buckets.size > 5000) {
    for (const [name, value] of buckets) if (value.reset <= now) buckets.delete(name);
  }
  return {
    ok: bucket.count <= limit,
    remaining: Math.max(0, limit - bucket.count),
    retryAfter: Math.max(1, Math.ceil((bucket.reset - now) / 1000))
  };
}

export function resetRateLimits() {
  buckets.clear();
}
