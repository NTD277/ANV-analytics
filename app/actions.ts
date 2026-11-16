"use server";

import { updateTag } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/auth/next-path";
import { beginLoginAttempt, clientIp } from "@/lib/auth/rate-limit";
import { assertSession } from "@/lib/auth/require";
import { authConfigProblem, checkPassword, createSessionToken, SESSION_COOKIE, SESSION_MAX_AGE_S } from "@/lib/auth/session";
import { isLocale } from "@/lib/i18n/config";
import { forgetToken } from "@/lib/shopify/client";
import { getStore, listStores } from "@/lib/stores/repository";

export type LoginState = {
  error?: "wrong" | "not_configured" | "weak_config" | "rate_limited";
  /** With "rate_limited": seconds until the next attempt is accepted. */
  retryAfterS?: number;
};

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  // fail closed on a missing or guessable config (session.ts enforces the same rule for cookies)
  const problem = authConfigProblem();
  if (problem) return { error: problem === "missing" ? "not_configured" : "weak_config" };

  // best-effort, per-instance limiter (lib/auth/rate-limit.ts); reserved before the password is checked
  const gate = beginLoginAttempt(clientIp(await headers()));
  if (!gate.ok) return { error: "rate_limited", retryAfterS: gate.retryAfterS };

  const ok = await checkPassword(String(formData.get("password") ?? ""));
  gate.finish(ok);
  if (!ok) {
    await new Promise((r) => setTimeout(r, 400)); // slows down a single client; the limiter handles bursts
    return { error: "wrong" };
  }
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(Date.now()), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_S,
  });
  const lang = String(formData.get("lang") ?? "en");
  // normalized same-site path only (no dot segments → can't become protocol-relative //host)
  redirect(safeNextPath(String(formData.get("next") ?? ""), `/${isLocale(lang) ? lang : "en"}`));
}

export async function logout(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

/**
 * Refresh button: expire every cached Shopify response of one store and re-render the current page.
 * Also drops the in-memory access token so the next request re-mints it (picks up newly granted scopes).
 */
export async function refreshStore(storeId: string): Promise<void> {
  await assertSession();
  const store = await getStore(storeId);
  if (!store) return;
  forgetToken(storeId);
  updateTag(`store:${storeId}`);
  // a shared PayPal account: its transactions / balances are cached under the lead store, and the money-by-store
  // table reads every member's PayPal orders
  for (const id of store.paypalAccount?.stores ?? []) updateTag(`paypal:${id}`);
}

export async function refreshAllStores(): Promise<void> {
  await assertSession();
  for (const s of await listStores()) {
    forgetToken(s.id);
    updateTag(`store:${s.id}`);
  }
}
