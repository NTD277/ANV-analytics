/**
 * Validate the post-login `?next=` target. Returns a normalized same-origin path under /en or /vi
 * (pathname + search), or `fallback`.
 *
 * The value is resolved with the URL parser first and the *normalized* form is returned, so dot
 * segments (`/en/..//evil.com`, `/en/%2e%2e//evil.com`) can never turn into a protocol-relative
 * `//evil.com` after the redirect.
 */
export function safeNextPath(next: string, fallback: string): string {
  if (!next.startsWith("/") || next.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(next)) return fallback;
  // a real `next` comes from proxy.ts (an already-normalized pathname) → dot segments are never legitimate
  const rawPath = next.split(/[?#]/, 1)[0];
  if (/\.\.|%2e/i.test(rawPath)) return fallback;
  let url: URL;
  try {
    url = new URL(next, "http://x");
  } catch {
    return fallback;
  }
  if (url.origin !== "http://x" || url.pathname.includes("//") || !/^\/(en|vi)(\/|$)/.test(url.pathname)) {
    return fallback;
  }
  return url.pathname + url.search;
}
