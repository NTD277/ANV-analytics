import "server-only";
import { mapPool } from "@/lib/pool";
import { isDemoStore } from "@/lib/shopify/demo";
import { findOrdersByPaymentIds, isPaymentIdLike } from "@/lib/shopify/paypal-orders";
import { listStores, paypalAccountName, readEnvPaypalAccounts, type StoreConfig } from "@/lib/stores/repository";
import { listStorePaypalPayments, paypalSourceId, type OrderRef } from "./attribution";
import type { PaypalTxn } from "./reporting";

/**
 * PayPal accounts as a whole — the "PayPal account" page, its exports and the accounts' Google Sheets tabs: every
 * balance-affecting transaction, whichever store it belongs to, with that store. An account is either configured on
 * its own (PAYPAL_ACCOUNT_<KEY>_*, with or without stores using it) or comes from the stores' PayPal settings (one
 * store's credentials, or a group sharing them). Its dates are always UTC (user's choice, 2026-11-16): the same
 * whichever store's page exports it, so a transaction always lands in the same tab with the same cells.
 */

/** Every account's dates. */
export const PAYPAL_ACCOUNT_ZONE = "UTC";

export type PaypalAccountContext = {
  /** The id the account is read as (reporting.ts): "pp.<key>" for PAYPAL_ACCOUNT_<KEY>_*, else its lead store's id. */
  id: string;
  /** The account's email (lowercase), when known. */
  email: string | null;
  /** Its name: the email, else "<lead store> PayPal account" — also its Google Sheets tab. */
  name: string;
  /** Stores using the account, sorted by name (none for an account configured without a store). */
  stores: { id: string; name: string }[];
  /** More than one store: transactions are told apart by their orders' payment IDs. */
  shared: boolean;
  /** Its own PayPal spreadsheet (PAYPAL_ACCOUNT_<KEY>_SHEET_ID / the lead store's PAYPAL_SHEET_ID), else the default. */
  spreadsheet?: string;
  /** The daily export runs for it (not opted out). */
  monthly: boolean;
  /** Sandbox credentials (test money: left out of the balances' total). */
  sandbox: boolean;
  timeZone: string;
};

/** The store's display name in the account's "Store" column: its label, else its domain. */
const storeName = (s: StoreConfig) => s.label?.trim() || s.domain.replace(/.myshopify.com$/, "");

/** Every PayPal account (the demo store's only with `demo`), configured ones first, then by name. */
export async function listPaypalAccounts(opts: { demo?: boolean } = {}): Promise<PaypalAccountContext[]> {
  const all = await listStores();
  const named = (ids: string[]) =>
    ids
      .map((id) => {
        const s = all.find((x) => x.id === id);
        return { id, name: s ? storeName(s) : id };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  const configured = readEnvPaypalAccounts().map(
    (a): PaypalAccountContext => {
      const ids = all.filter((s) => s.paypalAccount?.lead === a.id).map((s) => s.id);
      return {
        id: a.id,
        email: a.email,
        name: a.email,
        stores: named(ids),
        shared: ids.length > 1,
        spreadsheet: a.spreadsheet,
        monthly: all.find((s) => s.paypalAccount?.lead === a.id)?.paypalAccount?.monthly ?? a.monthly,
        sandbox: a.paypal.sandbox,
        timeZone: PAYPAL_ACCOUNT_ZONE,
      };
    },
  );
  // accounts that come from the stores: one per lead store (a store with its own credentials, or a group's lead)
  const fromStores = all
    .filter((s) => s.paypal && paypalSourceId(s) === s.id && (opts.demo || !isDemoStore(s)))
    .map((lead): PaypalAccountContext => {
      const ids = lead.paypalAccount?.stores ?? [lead.id];
      return {
        id: lead.id,
        email: lead.paypalAccount?.email ?? lead.paypalEmail?.toLowerCase() ?? null,
        name: paypalAccountName(lead),
        stores: named(ids),
        shared: ids.length > 1,
        spreadsheet: lead.paypalSheet?.spreadsheet,
        monthly: lead.paypalAccount?.monthly ?? lead.paypalSheet?.accountMonthly !== false,
        sandbox: Boolean(lead.paypal?.sandbox),
        timeZone: PAYPAL_ACCOUNT_ZONE,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...configured.sort((a, b) => a.name.localeCompare(b.name)), ...fromStores];
}

/** The PayPal account read as `id` (see PaypalAccountContext.id), else null. */
export async function getPaypalAccountById(id: string): Promise<PaypalAccountContext | null> {
  return (await listPaypalAccounts({ demo: true })).find((a) => a.id === id) ?? null;
}

/** The PayPal account `store` uses (null without PayPal credentials). */
export async function loadPaypalAccount(store: StoreConfig): Promise<PaypalAccountContext | null> {
  if (!store.paypal) return null;
  return getPaypalAccountById(paypalSourceId(store));
}

/** The store (and its order) a transaction belongs to. */
export type AccountOwner = { storeId: string; store: string; order: OrderRef };

/** findOrdersByPaymentIds takes ≤ 50 ids per call. */
const LOOKUP_CHUNK = 50;

/**
 * Which store each of `rows` belongs to — the store with an order paid with the transaction's invoice ID (Shopify
 * sends the payment ID as PayPal's invoice ID). Keyed by invoice ID. A shared account: every store's PayPal orders
 * since `sinceDay` (the attribution the stores' own PayPal pages use, cached). A store's own account: just the
 * invoice IDs of `rows`, looked up in its orders. `failed` = stores whose orders couldn't be read (their transactions
 * show no store); lookups still to start after `deadline` are skipped the same way.
 */
export async function accountOwners(
  account: PaypalAccountContext,
  rows: PaypalTxn[],
  sinceDay: string,
  opts: { deadline?: number } = {},
): Promise<{ owners: Map<string, AccountOwner>; failed: string[] }> {
  const owners = new Map<string, AccountOwner>();
  const failed: string[] = [];
  if (account.shared) {
    const lists = await Promise.all(account.stores.map(async (s) => ({ s, res: await listStorePaypalPayments(s.id, sinceDay) })));
    // stores in name order: should two stores claim the same payment ID, the first keeps it
    for (const { s, res } of lists) {
      if (!res.ok) {
        failed.push(s.name);
        continue;
      }
      for (const [id, order] of Object.entries(res.data.payments)) {
        if (!owners.has(id)) owners.set(id, { storeId: s.id, store: s.name, order });
      }
    }
    return { owners, failed };
  }
  const own = account.stores[0];
  if (!own) return { owners, failed }; // an account configured without a store
  const ids = [...new Set(rows.map((r) => r.invoiceId).filter(isPaymentIdLike))].sort();
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += LOOKUP_CHUNK) chunks.push(ids.slice(i, i + LOOKUP_CHUNK));
  let failures = 0;
  await mapPool(chunks, 3, async (chunk) => {
    if (opts.deadline && Date.now() > opts.deadline) {
      failures++;
      return;
    }
    const res = await findOrdersByPaymentIds(own.id, chunk).catch(() => null);
    if (!res?.ok) {
      failures++;
      return;
    }
    for (const [id, order] of Object.entries(res.data)) owners.set(id, { storeId: own.id, store: own.name, order });
  });
  if (failures) failed.push(own.name);
  return { owners, failed };
}
