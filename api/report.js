import { createHash } from "node:crypto";

const MAX_BODY_BYTES = 2_250_000;
const MAX_IMAGE_BYTES = Math.floor(1.5 * 1024 * 1024);
const ALLOWED_CATEGORIES = new Set([
  "Analyze problem",
  "Video download",
  "HD / quality / audio",
  "Photo download",
  "Interface / layout",
  "Other"
]);
const memoryWindows = new Map();

function json(res, status, payload) {
  return res.status(status).json(payload);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function cleanText(value, maxLength) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, maxLength);
}

function validEmail(value) {
  if (!value) return true;
  return value.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validateImage(image) {
  if (!image) return null;
  if (typeof image !== "object" || typeof image.base64 !== "string") {
    throw new Error("Image attachment is invalid.");
  }
  const mime = String(image.contentType || "").toLowerCase();
  const mimeExtensions = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp"
  };
  if (!mimeExtensions[mime]) throw new Error("Only PNG, JPG, and WebP screenshots are supported.");

  const encoded = image.base64;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 8) {
    throw new Error("Image attachment is too large or invalid.");
  }
  const buffer = Buffer.from(encoded, "base64");
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) throw new Error("Image attachment is larger than 1.5 MB.");

  const isPng = mime === "image/png" && buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isJpeg = mime === "image/jpeg" && buffer.length >= 3 &&
    buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isWebp = mime === "image/webp" && buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
  if (!isPng && !isJpeg && !isWebp) throw new Error("The screenshot file does not match its image format.");

  return {
    content: encoded,
    filename: "tikdown-report." + mimeExtensions[mime],
    content_type: mime
  };
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  const ip = Array.isArray(forwarded) ? forwarded[0] : String(forwarded || req.headers["x-real-ip"] || "unknown").split(",")[0];
  return ip.trim().slice(0, 120) || "unknown";
}

async function checkRateLimit(req) {
  const digest = createHash("sha256").update(getClientIp(req)).digest("hex").slice(0, 28);
  const key = "tikdown:report:" + digest;
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (redisUrl && redisToken) {
    try {
      const base = redisUrl.replace(/\/+$/, "");
      const response = await fetch(base + "/pipeline", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + redisToken,
          "Content-Type": "application/json"
        },
        body: JSON.stringify([
          ["INCR", key],
          ["EXPIRE", key, "900"]
        ])
      });
      if (!response.ok) throw new Error("Rate-limit store unavailable.");
      const result = await response.json();
      const count = Number(result?.[0]?.result);
      if (!Number.isFinite(count)) throw new Error("Rate-limit response invalid.");
      return count <= 4;
    } catch {
      // Use a per-instance fallback if the Redis service is temporarily unavailable.
    }
  }

  const now = Date.now();
  const current = memoryWindows.get(digest);
  if (!current || now - current.startedAt > 15 * 60 * 1000) {
    memoryWindows.set(digest, { startedAt: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= 4;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { ok: false, error: "Method not allowed." });
  }

  const origin = req.headers.origin;
  const requestHost = String(req.headers["x-forwarded-host"] || req.headers.host || "")
    .split(",")[0].trim().toLowerCase();
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (requestHost && originHost !== requestHost) {
        return json(res, 403, { ok: false, error: "Request origin is not allowed." });
      }
    } catch {
      return json(res, 403, { ok: false, error: "Request origin is invalid." });
    }
  }

  const rawBody = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return json(res, 413, { ok: false, error: "The report is too large. Reduce the screenshot size." });
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); }
    catch { return json(res, 400, { ok: false, error: "Invalid report data." }); }
  }
  if (!body || typeof body !== "object") return json(res, 400, { ok: false, error: "Invalid report data." });

  // Quietly ignore automated submissions that fill the hidden field.
  if (cleanText(body.website, 180)) return json(res, 200, { ok: true });

  const startedAt = Number(body.startedAt);
  const elapsed = Date.now() - startedAt;
  if (!Number.isFinite(startedAt) || elapsed < 1800 || elapsed > 12 * 60 * 60 * 1000) {
    return json(res, 400, { ok: false, error: "Please reopen the report form and try again." });
  }

  const name = cleanText(body.name, 60);
  const email = cleanText(body.email, 120);
  const category = cleanText(body.category, 60);
  const details = cleanText(body.details, 1500);
  const page = cleanText(body.page, 160);
  const userAgent = cleanText(body.userAgent, 240);

  if (name.length < 2) return json(res, 400, { ok: false, error: "Please enter your name or username." });
  if (!validEmail(email)) return json(res, 400, { ok: false, error: "Please enter a valid email address or leave the field blank." });
  if (!ALLOWED_CATEGORIES.has(category)) return json(res, 400, { ok: false, error: "Please choose a valid issue category." });
  if (details.length < 12) return json(res, 400, { ok: false, error: "Please describe the issue in at least 12 characters." });

  let attachment;
  try { attachment = validateImage(body.image); }
  catch (error) { return json(res, 400, { ok: false, error: error.message }); }

  const apiKey = process.env.RESEND_API_KEY;
  const recipient = process.env.REPORT_TO_EMAIL;
  // The Resend sandbox sender is restricted to the Resend account owner inbox.
  const sender = process.env.REPORT_FROM_EMAIL;
  if (!apiKey || !recipient || !sender) {
    return json(res, 503, {
      ok: false,
      code: "REPORT_EMAIL_NOT_CONFIGURED",
      error: "Report email delivery is not configured."
    });
  }

  const allowed = await checkRateLimit(req);
  if (!allowed) return json(res, 429, { ok: false, error: "Too many reports. Please try again in 15 minutes." });

  const submittedAt = new Date().toISOString();
  const safeName = escapeHtml(name);
  const safeEmail = escapeHtml(email || "Not provided");
  const safeCategory = escapeHtml(category);
  const safeDetails = escapeHtml(details).replace(/\n/g, "<br>");
  const safePage = escapeHtml(page || "/");
  const safeAgent = escapeHtml(userAgent || "Not supplied");
  const imageLine = attachment
    ? "<p style='margin:0 0 8px;color:#666'>Screenshot attached: " + escapeHtml(attachment.filename) + "</p>"
    : "<p style='margin:0 0 8px;color:#666'>No screenshot attached.</p>";

  const html = [
    "<div style='margin:0 auto;max-width:680px;padding:28px;background:#111217;color:#ececf0;font-family:Arial,sans-serif;border:1px solid #2a2b33;border-radius:14px'>",
    "<div style='font-size:11px;letter-spacing:2px;color:#f06b80'>TIKDOWN / SUPPORT CHANNEL</div>",
    "<h1 style='margin:12px 0 5px;font-size:25px'>Downloader report</h1>",
    "<p style='margin:0 0 22px;color:#92939d;font-size:13px'>A new report has been submitted from the website.</p>",
    "<div style='padding:16px;background:#1b1c23;border:1px solid #30313a;border-radius:10px'>",
    "<p><b>Reporter</b><br>" + safeName + "</p>",
    "<p><b>Contact email</b><br>" + safeEmail + "</p>",
    "<p><b>Category</b><br>" + safeCategory + "</p>",
    "<p><b>Reason</b><br>" + safeDetails + "</p>",
    imageLine,
    "<p><b>Submitted</b><br>" + escapeHtml(submittedAt) + "</p>",
    "<p><b>Page</b><br>" + safePage + "</p>",
    "<p><b>Browser</b><br>" + safeAgent + "</p>",
    "</div><p style='margin:17px 0 0;color:#71727d;font-size:11px'>Sent by the TIKDOWN Downloader report form.</p></div>"
  ].join("");

  const text = [
    "TIKDOWN / DOWNLOADER REPORT",
    "",
    "Reporter: " + name,
    "Contact email: " + (email || "Not provided"),
    "Category: " + category,
    "",
    "Reason:",
    details,
    "",
    "Screenshot: " + (attachment ? attachment.filename : "Not attached"),
    "Submitted: " + submittedAt,
    "Page: " + (page || "/"),
    "Browser: " + (userAgent || "Not supplied")
  ].join("\n");

  const emailPayload = {
    from: sender,
    to: [recipient],
    subject: "[TIKDOWN] Downloader report · " + category,
    html,
    text,
    ...(email ? { reply_to: email } : {}),
    ...(attachment ? { attachments: [attachment] } : {})
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const upstream = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(emailPayload),
      signal: controller.signal
    });
    if (!upstream.ok) {
      // Do not write reporter content or secret values into server logs.
      console.error("[TIKDOWN report] Email provider rejected a report:", upstream.status);
      return json(res, 502, {
        ok: false,
        error: "The email provider rejected the report. Please try again later."
      });
    }
    const result = await upstream.json().catch(() => ({}));
    return json(res, 200, { ok: true, id: result.id || null });
  } catch (error) {
    console.error("[TIKDOWN report] Email delivery request failed:", error?.name || "Error");
    return json(res, 502, { ok: false, error: "The report could not reach the email provider. Please try again." });
  } finally {
    clearTimeout(timeout);
  }
}
