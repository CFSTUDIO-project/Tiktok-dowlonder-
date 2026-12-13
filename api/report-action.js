import { createDecipheriv, createHash } from "node:crypto";

const SITE_URL = "https://tiktok-dowlonde.vercel.app";
const STATUS = {
  accepted: {
    label: "Accepted",
    subject: "Your report has been accepted",
    color: "#238b62",
    variants: [
      "We have reviewed the details you shared and accepted your report. It has been added to our support review queue so the issue can be assessed carefully.\n\nAcceptance means the report is ready for follow-up; it does not mean a fix has already been released. We will use the reference number below when checking this submission.",
      "Your submission has passed our initial review. Thank you for explaining what happened; the report is now accepted for follow-up by the TIKDOWN team.\n\nWe will assess the behaviour you described and consider whether it can be reproduced. Your report reference is included below so the update can be matched to the right submission.",
      "We have recorded your feedback and accepted this report for further attention. The information you provided will help us understand where the experience can improve.\n\nOur next step is to review the issue in context. We appreciate the time you took to send a clear report."
    ]
  },
  declined: {
    label: "Declined",
    subject: "An update about your report",
    color: "#b94155",
    variants: [
      "After reviewing the information submitted, we are unable to proceed with this report at this time. The issue may need more detail or a reproducible example before it can be verified.\n\nYou can submit a new report with the steps you followed, what you expected to happen, and what happened instead. A screenshot can also help when it does not contain private information.",
      "We have reviewed your submission carefully. Unfortunately, it does not currently contain enough information for our team to take it forward. This does not make your feedback unimportant.\n\nShould you send another report, please include the affected feature and the exact sequence that leads to the problem. This will make it easier for the team to check.",
      "Thank you for sharing the issue with us. We cannot accept this report for action in its current form, as we are not yet able to verify the problem from the details provided.\n\nYou are welcome to send a clearer report if you can reproduce the issue. Please avoid including passwords, verification codes, or other private account details."
    ]
  },
  in_progress: {
    label: "In the process",
    subject: "Your report is being reviewed",
    color: "#b7812d",
    variants: [
      "Your report is now in progress. Our team is looking into the details and checking what may be causing the issue. We will share another update when there is meaningful progress.\n\nThe investigation may involve checking the affected workflow and comparing it with the behaviour described in your report. Thank you for your patience while we review it.",
      "We have started reviewing your submission. The report is currently being investigated, and the information you provided is being used to guide the next checks.\n\nThere is no confirmed resolution yet, but the issue is now in the active review queue. We will contact you again when we have a useful update.",
      "Your report has moved into the active review stage. We are checking the behaviour you described and will provide a follow-up when we have a useful update.\n\nYour reference number below can help identify this report if you need to reply to this message."
    ]
  }
};

function htmlEscape(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function page(res, status, title, description, token = "", actionLabel = "") {
  const safeToken = htmlEscape(token);
  const form = token
    ? '<form method="POST" action="/api/report-action"><input type="hidden" name="token" value="' + safeToken + '"><button type="submit">Confirm ' + htmlEscape(actionLabel) + '</button></form>'
    : "";
  const html = [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="referrer" content="no-referrer"><title>', htmlEscape(title), ' · TIKDOWN</title><style>',
    "*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(circle at 50% 0,#29202a 0,transparent 42%),#0d0e12;color:#f4f2f4;font-family:Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif}",
    ".shell{width:min(100%,520px);padding:30px;border:1px solid #333039;border-radius:22px;background:linear-gradient(155deg,rgba(35,31,39,.96),rgba(17,18,23,.98));box-shadow:0 28px 90px #0008}",
    ".brand{display:flex;align-items:center;gap:11px;color:#f4f2f4;font-size:14px;font-weight:850;letter-spacing:2px}.mark{display:grid;place-items:center;width:36px;height:36px;border-radius:11px;background:linear-gradient(145deg,#ff7185,#a91f37);font-weight:900;color:#fff}",
    ".eyebrow{margin:31px 0 9px;color:#ff8194;font-size:10px;font-weight:800;letter-spacing:2px}.title{margin:0;font-size:clamp(28px,7vw,38px);line-height:1.08;letter-spacing:-1.4px}.description{margin:14px 0 0;color:#aaa6b1;line-height:1.7;font-size:14px}",
    ".notice{margin:23px 0;padding:15px;border:1px solid #39343e;border-radius:13px;background:#17171e;color:#e8e2e9;font-size:13px;line-height:1.6}",
    "button{width:100%;margin-top:22px;padding:15px 18px;border:0;border-radius:12px;background:linear-gradient(110deg,#ef536d,#b32949);color:white;font-size:14px;font-weight:800;cursor:pointer}",
    ".foot{margin:24px 0 0;padding-top:17px;border-top:1px solid #302d35;color:#77727e;font-size:10px;letter-spacing:1.3px}",
    '</style></head><body><main class="shell"><div class="brand"><span class="mark">T</span><span>TIK<span style="color:#ff8194">DOWN</span></span></div>',
    '<p class="eyebrow">PRIVATE SUPPORT ACTION</p><h1 class="title">', htmlEscape(title), '</h1><p class="description">', htmlEscape(description), '</p>',
    '<div class="notice">This action is available only through the private link in your TIKDOWN admin email. Confirming it sends one status update to the reporter. Opening this page alone does not send anything.</div>',
    form, '<p class="foot">TIKDOWN / DOWNLOADER REPORT · SECURE ADMIN ACTION</p></main></body></html>'
  ].join("");
  res.status(status).setHeader("Content-Type", "text/html; charset=utf-8");
  return res.send(html);
}

function decodeActionToken(token, secret) {
  if (typeof token !== "string" || token.length > 12000) throw new Error("invalid");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("invalid");
  const key = createHash("sha256").update(secret).digest();
  const iv = Buffer.from(parts[0], "base64url");
  const tag = Buffer.from(parts[1], "base64url");
  const encrypted = Buffer.from(parts[2], "base64url");
  if (iv.length !== 12 || tag.length !== 16 || !encrypted.length) throw new Error("invalid");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  const payload = JSON.parse(plain.toString("utf8"));
  if (!payload || !/^[0-9a-f-]{36}$/i.test(payload.reportId || "")) throw new Error("invalid");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email || "")) throw new Error("invalid");
  if (!STATUS[payload.status] || !Number.isFinite(payload.exp)) throw new Error("invalid");
  if (payload.exp < Date.now()) throw new Error("expired");
  return payload;
}

function requestOriginAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
  try { return new URL(origin).host.toLowerCase() === host; }
  catch { return false; }
}

function makeReply(payload, statusInfo, variantIndex) {
  const name = htmlEscape(payload.name);
  const category = htmlEscape(payload.category);
  const reference = htmlEscape(payload.reportId.slice(0, 8).toUpperCase());
  const detail = statusInfo.variants[variantIndex % statusInfo.variants.length];
  const color = statusInfo.color;
  const detailHtml = String(detail).split(/\n{2,}/).map((paragraph) =>
    '<p style="margin:0 0 13px;color:#e0e1e8;font-size:14px;line-height:1.8">' + htmlEscape(paragraph) + '</p>'
  ).join("");
  const html = [
    '<!doctype html><html lang="en"><body style="margin:0;padding:0;background:#0d0f14;font-family:Arial,Helvetica,sans-serif;color:#f2f1f4">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#0d0f14;padding:32px 12px"><tr><td align="center">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;background:#15171e;border:1px solid #30323d;border-radius:18px;overflow:hidden">',
    '<tr><td style="padding:25px 28px;border-bottom:1px solid #30323d;background:#191b23">',
    '<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td width="38" height="38" align="center" valign="middle" style="background:#b52d4b;border-radius:11px;color:#fff;font-weight:900;font-size:18px">T</td><td style="padding-left:12px;color:#f5f2f5;font-size:16px;font-weight:900;letter-spacing:2px">TIK<span style="color:#ff8296">DOWN</span></td></tr></table>',
    '<div style="margin-top:18px;color:#ff8194;font-size:10px;font-weight:700;letter-spacing:2px">TIKDOWN SUPPORT / DOWNLOADER REPORT</div>',
    '</td></tr><tr><td style="padding:34px 28px 30px">',
    '<div style="display:inline-block;padding:7px 11px;border:1px solid ', color, '66;border-radius:30px;background:', color, '19;color:', color, ';font-size:10px;font-weight:800;letter-spacing:1px">', htmlEscape(statusInfo.label.toUpperCase()), '</div>',
    '<h1 style="margin:19px 0 9px;color:#fff;font-size:30px;line-height:1.12;letter-spacing:-.8px">Thank you for reporting.</h1>',
    '<p style="margin:0 0 21px;color:#aaaeb9;font-size:14px;line-height:1.7">Hello ', name, ', we appreciate you taking the time to send feedback to TIKDOWN.</p>',
    detailHtml,
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:26px;background:#1d2029;border:1px solid #343743;border-radius:12px"><tr><td style="padding:17px 18px">',
    '<div style="color:#858b98;font-size:10px;letter-spacing:1.5px;font-weight:700">REPORT SUMMARY</div>',
    '<div style="margin-top:12px;color:#a9aebb;font-size:11px">REFERENCE</div><div style="margin-top:3px;color:#f4f2f5;font-size:13px;font-weight:700">', reference, '</div>',
    '<div style="margin-top:12px;color:#a9aebb;font-size:11px">CATEGORY</div><div style="margin-top:3px;color:#f4f2f5;font-size:13px;font-weight:700">', category, '</div>',
    '</td></tr></table>',
    '<p style="margin:24px 0 0;color:#969ba7;font-size:12px;line-height:1.7">Your feedback helps us make the downloader clearer and more reliable. You can reply directly to this email to contact the support team.</p>',
    '</td></tr><tr><td style="padding:20px 28px;border-top:1px solid #30323d;background:#111319">',
    '<div style="color:#d7d7df;font-size:12px;font-weight:700">TIKDOWN Support</div>',
    '<div style="margin-top:5px;color:#747b88;font-size:10px;line-height:1.6">DOWNLOADER REPORT · BUILT FOR BETTER DOWNLOADS</div>',
    '<a href="', SITE_URL, '" style="display:inline-block;margin-top:12px;color:#ff8194;font-size:11px;text-decoration:none">Visit TIKDOWN ↗</a>',
    '</td></tr></table><p style="margin:16px 0 0;color:#656b77;font-size:10px">This is an automatic status notification for your submitted report.</p>',
    '</td></tr></table></body></html>'
  ].join("");
  const text = [
    "TIKDOWN / DOWNLOADER REPORT",
    "",
    "Thank you for reporting, " + payload.name + ".",
    "Status: " + statusInfo.label,
    "",
    detail,
    "",
    "Reference: " + payload.reportId.slice(0, 8).toUpperCase(),
    "Category: " + payload.category,
    "",
    "You can reply directly to this email to contact TIKDOWN Support.",
    SITE_URL
  ].join("\n");
  return { html, text };
}

async function readRequestBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  let raw = typeof req.body === "string" ? req.body : "";
  if (!raw && req[Symbol.asyncIterator]) {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    raw = Buffer.concat(chunks).toString("utf8");
  }
  if (!raw) return {};
  if (raw.trim().startsWith("{")) {
    try { return JSON.parse(raw); } catch { return {}; }
  }
  return Object.fromEntries(new URLSearchParams(raw));
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");

  const secret = process.env.REPORT_ACTION_SECRET;
  if (!secret) return page(res, 503, "Action unavailable", "The secure report action is not configured.");

  if (req.method === "GET") {
    const url = new URL(req.url || "/", SITE_URL);
    const token = url.searchParams.get("token") || "";
    try {
      const payload = decodeActionToken(token, secret);
      const info = STATUS[payload.status];
      return page(res, 200, "Confirm " + info.label, "You are about to mark report " + payload.reportId.slice(0, 8).toUpperCase() + " as " + info.label + ". Continue only if this is your intended decision.", token, info.label);
    } catch (error) {
      return page(res, 410, error.message === "expired" ? "Action expired" : "Action unavailable", error.message === "expired" ? "This private decision link has expired. Ask for a fresh report notification if you still need to act." : "This decision link is invalid or has already expired.");
    }
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return page(res, 405, "Method not allowed", "Use a valid private decision link.");
  }

  // The encrypted, expiring action token is the authorization capability. Do not
  // enforce Origin host equality here: email clients and Vercel aliases can differ.
  const body = await readRequestBody(req);
  const token = String(body?.token || "");
  let payload;
  try {
    payload = decodeActionToken(token, secret);
  } catch (error) {
    return page(res, 410, error.message === "expired" ? "Action expired" : "Action unavailable", "This decision link is invalid or expired.");
  }

  const apiKey = process.env.RESEND_API_KEY;
  const sender = process.env.REPORT_FROM_EMAIL;
  const supportAddress = process.env.REPORT_TO_EMAIL;
  if (!apiKey || !sender || !supportAddress) return page(res, 503, "Email unavailable", "The mail service is not configured. No status update was sent.");

  const info = STATUS[payload.status];
  const variantIndex = createHash("sha256").update(payload.reportId).digest()[0] % info.variants.length;
  const message = makeReply(payload, info, variantIndex);
  const emailPayload = {
    from: sender,
    to: [payload.email],
    reply_to: supportAddress,
    subject: "[TIKDOWN] " + info.subject,
    html: message.html,
    text: message.text
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const upstream = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": "tikdown-report-" + payload.reportId + "-decision"
      },
      body: JSON.stringify(emailPayload),
      signal: controller.signal
    });
    if (!upstream.ok) {
      const providerError = await upstream.json().catch(() => ({}));
      const conflict = upstream.status === 409;
      console.error("[TIKDOWN report action] Provider rejected status email:", upstream.status, providerError?.name || "unknown", String(providerError?.message || "No provider message").slice(0, 240), providerError?.statusCode || "");
      return page(
        res,
        conflict ? 409 : 502,
        conflict ? "A decision was already submitted" : "Update could not be sent",
        conflict
          ? "This report has already received a decision, or another decision is currently being processed. No second status email was sent."
          : "The email provider could not send the update. Please retry the same action shortly; the link remains valid until it expires."
      );
    }
    return page(res, 200, "Status update sent", "The report has been marked as " + info.label + ". A branded status email has been sent to the reporter.");
  } catch (error) {
    console.error("[TIKDOWN report action] Status delivery failed:", error?.name || "Error");
    return page(res, 502, "Update could not be sent", "The request did not complete. Retry the same action while the private link is still valid.");
  } finally {
    clearTimeout(timeout);
  }
}
