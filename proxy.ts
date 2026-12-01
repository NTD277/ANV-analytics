import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, SUPERADMIN_COOKIE, verifySessionToken, verifySuperadminToken } from "@/lib/auth/session";
import { defaultLocale, isLocale, LOCALE_COOKIE, type Locale } from "@/lib/i18n/config";

/**
 * Optimistic gate (no I/O): language prefix + signed session cookie.
 * Server Actions and data components re-check the session themselves.
 */

function pickLocale(req: NextRequest): Locale {
  const fromCookie = req.cookies.get(LOCALE_COOKIE)?.value;
  if (isLocale(fromCookie)) return fromCookie;
  const accept = req.headers.get("accept-language")?.toLowerCase() ?? "";
  return accept.startsWith("vi") || accept.includes(",vi") ? "vi" : defaultLocale;
}

/** Remember the language from the URL so "/" goes back to it. */
function remember(res: NextResponse, req: NextRequest, lang: Locale): NextResponse {
  if (req.cookies.get(LOCALE_COOKIE)?.value !== lang) {
    res.cookies.set(LOCALE_COOKIE, lang, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  }
  return res;
}

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const seg = pathname.split("/")[1];

  if (!isLocale(seg)) {
    const lang = pickLocale(req);
    return NextResponse.redirect(new URL(`/${lang}${pathname === "/" ? "" : pathname}${search}`, req.url));
  }

  const authed = await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value, Date.now());
  const isLogin = pathname === `/${seg}/login`;

  if (isLogin) {
    return remember(authed ? NextResponse.redirect(new URL(`/${seg}`, req.url)) : NextResponse.next(), req, seg);
  }
  if (!authed) {
    // Server Action without a session (expired / logged out in another tab): a plain 401 instead of a
    // redirect the action fetch would follow. The client buttons catch it and reload → /login below.
    if (req.headers.has("next-action")) {
      return new NextResponse("Session expired", { status: 401, headers: { "content-type": "text/plain" } });
    }
    const url = new URL(`/${seg}/login`, req.url);
    if (pathname !== `/${seg}`) url.searchParams.set("next", pathname + search);
    return remember(NextResponse.redirect(url), req, seg);
  }

  // Super-admin-only sections (logged in with APP_PASSWORD_SUPERADMIN): the PayPal account (2026-11-26) and the
  // AppLovin report (2026-12-01). For everyone else there is no such page: it goes to the page it sits under (the
  // store's PayPal / Analytics page), and its exports / routes / actions answer 404.
  const superOnly =
    pathname.match(/^\/(en|vi)\/s\/([^/]+)\/(paypal)\/account(\/.*)?$/) ?? pathname.match(/^\/(en|vi)\/s\/([^/]+)\/(applovin)(\/.*)?$/);
  if (superOnly && !(await verifySuperadminToken(req.cookies.get(SUPERADMIN_COOKIE)?.value, Date.now()))) {
    const [, lang, store, section, rest] = superOnly;
    const page = (!rest || rest === "/") && (req.method === "GET" || req.method === "HEAD") && !req.headers.has("next-action");
    if (!page) return new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain" } });
    const parent = section === "paypal" ? "paypal" : "analytics";
    return remember(NextResponse.redirect(new URL(`/${lang}/s/${store}/${parent}`, req.url)), req, seg);
  }

  // /en/s/<store> → /en/s/<store>/orders
  const storeRoot = pathname.match(/^\/(en|vi)\/s\/([^/]+)\/?$/);
  if (storeRoot) {
    return remember(NextResponse.redirect(new URL(`/${storeRoot[1]}/s/${storeRoot[2]}/orders`, req.url)), req, seg);
  }

  // every locale-prefixed response remembers the language, so LangSwitch (/en → /vi) sticks for "/"
  return remember(NextResponse.next(), req, seg);
}

export const config = {
  // The extension exclusion only applies to root-level files (public/ has no subfolders): a nested path
  // such as /en/s/x/orders/1.png must still pass through the session check.
  // /api/* is machine-to-machine (cron) and authenticates itself (bearer secret), so no locale / login here.
  matcher: ["/((?!_next/static|_next/image|api/|favicon\\.ico|robots\\.txt|[^/]+\\.(?:svg|png|jpg|jpeg|webp|ico|txt)$).*)"],
};
