import { getLimitState } from "../lib/limit.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, code: "METHOD_NOT_ALLOWED", error: "Method not allowed." });
  }

  // This endpoint only reads the current usage state. It does not consume a
  // request slot or change account data, so browser same-origin policy is
  // sufficient; the state-changing resolve endpoint keeps its Origin check.
  try {
    const limit = await getLimitState(req, res, "status");
    return res.status(200).json({ ok: true, limit });
  } catch {
    return res.status(503).json({
      ok: false,
      code: "LIMITER_UNAVAILABLE",
      error: "Usage protection is temporarily unavailable. Analysis is paused until protection reconnects."
    });
  }
}
