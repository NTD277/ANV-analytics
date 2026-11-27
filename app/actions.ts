"use server";

import { updateTag } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/auth/next-path";
import { beginLoginAttempt, clientIp } from "@/lib/auth/rate-limit";
import { assertSession, hasSuperadmin } from "@/lib/auth/require";
import {
  authConfigProblem,
  checkPassword,
  checkSuperadminPassword,
  createSessionToken,
  createSuperadminToken,
  SESSION_COOKIE,
  SESSION_MAX_AGE_S,
  SUPERADMIN_COOKIE,
  SUPERADMIN_MAX_AGE_S,
  superadminConfigProblem,
} from "@/lib/auth/session";
import { isLocale } from "@/lib/i18n/config";
import { PAYPAL_ACCOUNTS_TAG } from "@/lib/paypal/reporting";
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

  // the same box takes the super admin password (APP_PASSWORD_SUPERADMIN): it logs in AND opens the PayPal account
  // section. Nothing on the page tells the two apart, so a normal user never learns there is a second password.
  const password = String(formData.get("password") ?? "");
  const [user, admin] = await Promise.all([checkPassword(password), checkSuperadminPassword(password)]);
  const ok = user || admin;
  gate.finish(ok);
  if (!ok) {
    await new Promise((r) => setTimeout(r, 400)); // slows down a single client; the limiter handles bursts
    return { error: "wrong" };
  }
  const superProblem = superadminConfigProblem();
  if (superProblem === "weak" || superProblem === "same") {
    console.warn(`[auth] APP_PASSWORD_SUPERADMIN is ${superProblem === "weak" ? "too short" : "the same as APP_PASSWORD"}: nobody can open the PayPal account section`);
  }
  const jar = await cookies();
  const now = Date.now();
  const cookie = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/" };
  jar.set(SESSION_COOKIE, await createSessionToken(now), { ...cookie, maxAge: SESSION_MAX_AGE_S });
  // the normal password on a browser a super admin used before: back to a normal user
  if (admin) jar.set(SUPERADMIN_COOKIE, await createSuperadminToken(now), { ...cookie, maxAge: SUPERADMIN_MAX_AGE_S });
  else jar.delete(SUPERADMIN_COOKIE);
  const lang = String(formData.get("lang") ?? "en");
  // normalized same-site path only (no dot segments → can't become protocol-relative //host)
  redirect(safeNextPath(String(formData.get("next") ?? ""), `/${isLocale(lang) ? lang : "en"}`));
}

export async function logout(): Promise<void> {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  jar.delete(SUPERADMIN_COOKIE); // logging out locks the super admin area too
}

/**
 * Refresh button: expire every cached Shopify response of one store and re-render the current page.
 * Also drops the in-memory access token so the next request re-mints it (picks up newly granted scopes).
 * Its PayPal account's data (transactions, balance, open disputes) is expired with it; what the PayPal account page
 * shows for every account at once (balances, money on hold, disputes) only with `scope.paypalAccounts` — that page's
 * own Refresh (super admin only): rebuilding all of it is the slowest load in the app, and no other page shows it.
 */
export async function refreshStore(storeId: string, scope: { paypalAccounts?: boolean } = {}): Promise<void> {
  await assertSession();
  const store = await getStore(storeId);
  if (!store) return;
  forgetToken(storeId);
  updateTag(`store:${storeId}`);
  // a shared PayPal account: its transactions / balances are cached under the lead store, and the money-by-store
  // table reads every member's PayPal orders
  for (const id of store.paypalAccount?.stores ?? []) updateTag(`paypal:${id}`);
  // …or under the PayPal account configured on its own (PAYPAL_ACCOUNT_<KEY>_*)
  if (store.paypalAccount) updateTag(`paypal:${store.paypalAccount.lead}`);
  if (scope.paypalAccounts === true && (await hasSuperadmin())) updateTag(PAYPAL_ACCOUNTS_TAG);
}

/** Home's Refresh: every store's cached Shopify data (Home shows no PayPal card: the PayPal account page's caches stay). */
export async function refreshAllStores(): Promise<void> {
  await assertSession();
  for (const s of await listStores()) {
    forgetToken(s.id);
    updateTag(`store:${s.id}`);
  }
}
