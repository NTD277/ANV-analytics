import type { NextRequest } from "next/server";

/**
 * CSRF guard for JSON POST route handlers, on top of the SameSite=Lax session cookie: only a same-origin
 * fetch with a JSON body passes (a cross-site page can't send application/json without a CORS preflight,
 * which these routes never grant).
 */
export function isSameOriginJson(req: NextRequest): boolean {
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return false;
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
