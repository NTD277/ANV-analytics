import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: "404" };

/**
 * Every URL under /<lang>/ that matches no page (/vi/s/<store>/foo, /vi/xx …) gets the app's own 404
 * ((app)/not-found.tsx, inside the app layout) instead of Next's bare English one. Real pages and route handlers
 * always win over a catch-all. notFound() runs before anything is read, so it already happens while prerendering
 * and the response keeps its 404 status (a notFound() after the shell was sent stays 200 + noindex).
 */
export default function MissingPage() {
  notFound();
}
