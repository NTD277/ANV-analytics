import type { NextRequest } from "next/server";
import { isSameOriginJson } from "@/lib/auth/same-origin";
import { MAX_EXPORT_PARAMS } from "@/lib/export-limits";

/**
 * The CSV export routes' POST form: the same params as their GET query, as a JSON body {"params": "<query string>"}
 * from this site's own pages (the export dialogs use it for "selected": hundreds of ticked rows' ids don't fit a URL).
 * Returns the params, or the response refusing the request (cross-site 403, malformed 400, too large 413).
 */
export async function postedExportParams(req: NextRequest): Promise<URLSearchParams | Response> {
  if (!isSameOriginJson(req)) return plain("Cross-site request refused.", 403);
  const body = (await req.json().catch(() => null)) as { params?: unknown } | null;
  if (typeof body?.params !== "string") return plain("params is required.", 400);
  if (body.params.length > MAX_EXPORT_PARAMS) return plain("The export request is too large.", 413);
  return new URLSearchParams(body.params);
}

function plain(body: string, status: number): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
