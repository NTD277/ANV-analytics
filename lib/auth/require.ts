import "server-only";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Locale } from "@/lib/i18n/config";
import { SESSION_COOKIE, SUPERADMIN_COOKIE, verifySessionToken, verifySuperadminToken } from "./session";

/**
 * Defense in depth behind proxy.ts. Reads cookies() → call only inside <Suspense>
 * (data components) or inside Server Actions.
 */
export async function requireSession(lang: Locale = "en"): Promise<void> {
  await io(); // the clock read below must never end up in a prerendered shell
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!(await verifySessionToken(token, Date.now()))) redirect(`/${lang}/login`);
}

/**
 * This browser logged in with the super admin password (lib/auth/session.ts). Checks that cookie only: call it after
 * requireSession / assertSession. Same rules as requireSession (inside <Suspense> or a Server Action).
 */
export async function hasSuperadmin(): Promise<boolean> {
  await io();
  return verifySuperadminToken((await cookies()).get(SUPERADMIN_COOKIE)?.value, Date.now());
}

/** For Server Actions: throw instead of redirecting. */
export async function assertSession(): Promise<void> {
  await io();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!(await verifySessionToken(token, Date.now()))) throw new Error("UNAUTHORIZED");
}
