import { Badge, type BadgeProgress, type BadgeTone } from "@/components/ui/primitives";
import { fmt } from "@/lib/i18n/config";
import type { OrdersMessages } from "@/lib/i18n/messages/orders";

/**
 * Shopify admin status badges (tone + progress dot) for orders.
 * Labels come from lib/i18n/messages/orders.ts as `<prefix>_<ENUM_VALUE>`; unknown enum values
 * (new in a later API version) fall back to a humanized form instead of crashing.
 */

export type EnumPrefix = "fin" | "ful" | "ret" | "del" | "txk" | "txs" | "risk" | "rec" | "cancel" | "dispute" | "disputeType" | "disputeHint";

function humanize(value: string): string {
  const s = value.toLowerCase().replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function enumLabel(t: OrdersMessages, prefix: EnumPrefix, value: string | null | undefined): string {
  if (!value) return "—";
  return (t as Record<string, string>)[`${prefix}_${value}`] ?? humanize(value);
}

type Look = [BadgeTone, BadgeProgress | undefined];

const PAYMENT: Record<string, Look> = {
  PAID: ["neutral", "complete"],
  PENDING: ["warning", "incomplete"],
  AUTHORIZED: ["warning", "incomplete"],
  PARTIALLY_PAID: ["warning", "partial"],
  PARTIALLY_REFUNDED: ["warning", "partial"],
  REFUNDED: ["neutral", "complete"],
  VOIDED: ["neutral", "complete"],
  EXPIRED: ["warning", "incomplete"],
};

const FULFILLMENT: Record<string, Look> = {
  UNFULFILLED: ["attention", "incomplete"],
  OPEN: ["attention", "incomplete"],
  PARTIALLY_FULFILLED: ["warning", "partial"],
  IN_PROGRESS: ["attention", "partial"],
  PENDING_FULFILLMENT: ["attention", "partial"],
  FULFILLED: ["neutral", "complete"],
  ON_HOLD: ["warning", "incomplete"],
  SCHEDULED: ["warning", "incomplete"],
  REQUEST_DECLINED: ["critical", "incomplete"],
  RESTOCKED: ["neutral", "complete"],
  FULFILLMENT_NOT_REQUIRED: ["neutral", "complete"],
};

const RETURN: Record<string, Look> = {
  RETURN_REQUESTED: ["attention", "incomplete"],
  IN_PROGRESS: ["warning", "partial"],
  INSPECTION_COMPLETE: ["info", "partial"],
  RETURNED: ["neutral", "complete"],
  RETURN_FAILED: ["critical", "incomplete"],
};

const TX_STATUS: Record<string, BadgeTone> = {
  SUCCESS: "success",
  PENDING: "warning",
  AWAITING_RESPONSE: "attention",
  FAILURE: "critical",
  ERROR: "critical",
  UNKNOWN: "neutral",
};

/** Red while the store must answer (evidence deadline), amber while the bank decides, green when won. */
const DISPUTE: Record<string, BadgeTone> = {
  NEEDS_RESPONSE: "critical",
  UNDER_REVIEW: "warning",
  WON: "success",
  LOST: "neutral",
  ACCEPTED: "neutral",
  CHARGE_REFUNDED: "neutral",
};

const RISK: Record<string, BadgeTone> = { HIGH: "critical", MEDIUM: "warning", LOW: "success", NONE: "neutral", PENDING: "neutral" };

export function PaymentBadge({ status, t }: { status: string | null; t: OrdersMessages }) {
  if (!status) return <span className="text-faint">—</span>;
  const [tone, progress] = PAYMENT[status] ?? ["neutral", undefined];
  return (
    <Badge tone={tone} progress={progress}>
      {enumLabel(t, "fin", status)}
    </Badge>
  );
}

export function FulfillmentBadge({ status, t }: { status: string; t: OrdersMessages }) {
  const [tone, progress] = FULFILLMENT[status] ?? ["neutral", undefined];
  return (
    <Badge tone={tone} progress={progress}>
      {enumLabel(t, "ful", status)}
    </Badge>
  );
}

/** Nothing for NO_RETURN (like the admin, which leaves the cell empty). */
export function ReturnBadge({ status, t }: { status: string; t: OrdersMessages }) {
  if (!status || status === "NO_RETURN") return null;
  const [tone, progress] = RETURN[status] ?? ["neutral", undefined];
  return (
    <Badge tone={tone} progress={progress}>
      {enumLabel(t, "ret", status)}
    </Badge>
  );
}

export function TransactionStatusBadge({ status, t }: { status: string; t: OrdersMessages }) {
  return <Badge tone={TX_STATUS[status] ?? "neutral"}>{enumLabel(t, "txs", status)}</Badge>;
}

/** "Tranh chấp: Cần phản hồi" — a chargeback / inquiry on the order (DisputeStatus). */
export function DisputeBadge({ status, t }: { status: string; t: OrdersMessages }) {
  return <Badge tone={DISPUTE[status] ?? "neutral"}>{fmt(t.disputeBadge, { status: enumLabel(t, "dispute", status) })}</Badge>;
}

export function RiskBadge({ level, t }: { level: string; t: OrdersMessages }) {
  return <Badge tone={RISK[level] ?? "neutral"}>{enumLabel(t, "risk", level)}</Badge>;
}

/** Channel name: attribution display name → known source_name → raw source name. */
export function channelLabel(t: OrdersMessages, channel: string | null, sourceName: string | null): string | null {
  if (channel) return channel;
  if (!sourceName) return null;
  return (t as Record<string, string>)[`channel_${sourceName}`] ?? sourceName;
}
