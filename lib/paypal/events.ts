/**
 * PayPal transaction event codes (T-codes) → dashboard event groups.
 * Source: https://developer.paypal.com/reports/reference/t-codes (section names differ slightly;
 * "withdrawals to bank" = PayPal's equivalent of Shopify payouts is our interpretation).
 */

export const EVENT_GROUPS = ["payment", "refund", "withdrawal", "deposit", "conversion", "hold", "dispute", "fee", "other"] as const;
export type EventGroup = (typeof EVENT_GROUPS)[number];

export function isEventGroup(v: unknown): v is EventGroup {
  return typeof v === "string" && (EVENT_GROUPS as readonly string[]).includes(v);
}

export function eventGroup(code: string | null | undefined): EventGroup {
  const c = (code ?? "").toUpperCase();
  if (!/^T\d{4}$/.test(c)) return "other";
  const family = c.slice(1, 3);
  if (c === "T1110" || c === "T1111" || family === "12") return "dispute";
  if (c === "T1105") return "hold";
  switch (family) {
    case "00":
      return "payment";
    case "01":
      return "fee";
    case "02":
      return "conversion";
    case "03":
      return "deposit";
    case "04":
      return "withdrawal";
    case "11":
      return "refund";
    case "15":
    case "21":
      return "hold";
    default:
      return "other";
  }
}

/** Human status for PayPal's one-letter transaction_status. */
export const PAYPAL_STATUSES = ["S", "P", "D", "V"] as const;
