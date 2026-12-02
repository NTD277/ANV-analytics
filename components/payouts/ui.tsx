import Link from "next/link";
import type { ReactNode } from "react";
import { UpdatedAt } from "@/components/client/updated-at";
import { Badge, Banner, Card, cx, Skeleton, SkeletonTable, type BadgeProgress, type BadgeTone } from "@/components/ui/primitives";
import { formatMoney } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { payoutsMessages, txnTypeLabels } from "@/lib/i18n/messages/payouts";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import type { ExportLabels } from "./export-dialog";
import type { SheetLabels } from "./sheet-export-dialog";
import type { AllStoresLabels } from "./all-stores-sheet-dialog";

/* ------------------------------------------------------------------ status badges */

// Same palette as Shopify admin: Pending light blue, Scheduled yellow, Deposited grey.
const PAYOUT_TONES: Record<string, { tone: BadgeTone; progress?: BadgeProgress }> = {
  PENDING: { tone: "info" },
  SCHEDULED: { tone: "attention" },
  IN_TRANSIT: { tone: "attention" },
  PAID: { tone: "neutral" },
  WITHDRAWN: { tone: "neutral" },
  FAILED: { tone: "critical" },
  CANCELED: { tone: "neutral" },
  ACTION_REQUIRED: { tone: "warning" },
};

/** Payout / transaction payout status with Shopify-like wording (PAID → "Deposited", PAID withdrawal → "Withdrawn"). */
export function PayoutStatusBadge({
  status,
  lang,
  withdrawal = false,
}: {
  status: string;
  lang: Locale;
  withdrawal?: boolean;
}) {
  const key = withdrawal && status === "PAID" ? "WITHDRAWN" : status;
  const t = payoutsMessages[lang] as Record<string, string>;
  const look = PAYOUT_TONES[key] ?? { tone: "neutral" as const };
  return (
    <Badge tone={look.tone} progress={look.progress}>
      {t[`payout_${key}`] ?? titleCase(key)}
    </Badge>
  );
}

/**
 * Payout status of a balance transaction, worded and coloured like Shopify admin's Order transactions:
 * Pending (light blue) → Scheduled (yellow) → Deposited (grey).
 * The API reports IN_TRANSIT for transactions inside a payout that is still SCHEDULED — Shopify shows
 * those as "Scheduled", so both map to the same badge (the CSV export keeps the raw "in_transit").
 */
const TXN_TONES: Record<string, BadgeTone> = {
  PENDING: "info",
  SCHEDULED: "attention",
  PAID: "neutral",
  FAILED: "critical",
  CANCELED: "neutral",
  ACTION_REQUIRED: "warning",
};

export function txnDisplayStatus(status: string): string {
  return status === "IN_TRANSIT" ? "SCHEDULED" : status;
}

export function TxnStatusBadge({ status, lang }: { status: string; lang: Locale }) {
  const t = payoutsMessages[lang] as Record<string, string>;
  const key = txnDisplayStatus(status);
  return <Badge tone={TXN_TONES[key] ?? "neutral"}>{t[`txnStatus_${key}`] ?? titleCase(key)}</Badge>;
}

export function titleCase(enumValue: string): string {
  const s = enumValue.toLowerCase().replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function txnTypeLabel(type: string, lang: Locale): string {
  return (txnTypeLabels[lang] as Record<string, string>)[type] ?? titleCase(type);
}

/**
 * Row label like Shopify: adjustments are named after their reason + debit/credit
 * ("dispute_prevention_fee", -85 → "Dispute prevention fee debit").
 */
export function txnRowLabel(row: { type: string; adjustmentReason: string | null; amount: number }, lang: Locale): string {
  if (row.type === "ADJUSTMENT" && row.adjustmentReason) {
    const t = payoutsMessages[lang] as Record<string, string>;
    const reason = t[`adjReason_${row.adjustmentReason}`] ?? titleCase(row.adjustmentReason);
    return fmt(row.amount < 0 ? t.adjDebit : t.adjCredit, { reason });
  }
  return txnTypeLabel(row.type, lang);
}

/** Strings for the client export dialog (only what it shows, not the whole bundle). */
export function exportLabels(lang: Locale): ExportLabels {
  const t = payoutsMessages[lang];
  return {
    exportButton: t.exportButton,
    exportTitle: t.exportTitle,
    close: t.close,
    exportSection: t.exportSection,
    scopeCurrent: t.scopeCurrent,
    scopeAll: t.scopeAll,
    scopeSelected: t.scopeSelected,
    scopeSelectedOne: t.scopeSelectedOne,
    scopeSelectedMax: t.scopeSelectedMax,
    scopeSearch: t.scopeSearch,
    scopeSearchMore: t.scopeSearchMore,
    scopeSearchNone: t.scopeSearchNone,
    scopeDates: t.scopeDates,
    exportAs: t.exportAs,
    formatExcel: t.formatExcel,
    formatPlain: t.formatPlain,
    cancel: t.cancel,
    exportItems: t.exportItems,
    exportPreparing: t.exportPreparing,
    exportProgress: t.exportProgress,
    exportDone: t.exportDone,
    exportFailed: t.exportFailed,
    exportUnauthorized: t.exportUnauthorized,
    exportBadRequest: t.exportBadRequest,
    pickRange: t.pickRange,
    prevMonth: t.prevMonth,
    nextMonth: t.nextMonth,
    startDate: t.startDate,
    endDate: t.endDate,
  };
}

export function allStoresLabels(lang: Locale): AllStoresLabels {
  const t = payoutsMessages[lang];
  const picked: Record<string, string> = {};
  for (const [k, v] of Object.entries(t)) if (k.startsWith("all")) picked[k] = v;
  return {
    ...(picked as Omit<AllStoresLabels, "close" | "cancel" | "exportFailed" | "exportUnauthorized" | "errors">),
    close: t.close,
    cancel: t.cancel,
    exportFailed: t.exportFailed,
    exportUnauthorized: t.exportUnauthorized,
    errors: sheetLabels(lang).errors,
  };
}

export function sheetLabels(lang: Locale): SheetLabels {
  const t = payoutsMessages[lang];
  const errors: Record<string, string> = {};
  for (const [k, v] of Object.entries(t)) if (k.startsWith("sheetErr_")) errors[k.slice("sheetErr_".length)] = v;
  return {
    sheetButton: t.sheetButton,
    sheetButtonShort: t.sheetButtonShort,
    sheetTitle: t.sheetTitle,
    sheetDestination: t.sheetDestination,
    sheetTab: t.sheetTab,
    sheetOpen: t.sheetOpen,
    sheetHowItWorks: t.sheetHowItWorks,
    sheetShareWith: t.sheetShareWith,
    sheetNotConfigured: t.sheetNotConfigured,
    sheetSetupHint: t.sheetSetupHint,
    sheetSubmit: t.sheetSubmit,
    sheetReading: t.sheetReading,
    sheetWriting: t.sheetWriting,
    sheetDone: t.sheetDone,
    sheetTabLabel: t.sheetTabLabel,
    sheetTabsLoading: t.sheetTabsLoading,
    sheetNewTab: t.sheetNewTab,
    sheetSkipped: t.sheetSkipped,
    sheetAuto: t.sheetAuto,
    errors,
  };
}

/* ------------------------------------------------------------------ money */

export function Money({
  value,
  currency,
  lang,
  muted = false,
  strong = false,
}: {
  value: number;
  currency: string;
  lang: Locale;
  muted?: boolean;
  strong?: boolean;
}) {
  return (
    <span className={cx("tnum", muted && value === 0 && "text-faint", strong && "font-semibold text-ink")}>
      {formatMoney(value, currency, lang)}
    </span>
  );
}

/** Sum amount/fee/net per currency (a page can mix currencies in multi-currency accounts). */
export function totalsByCurrency<T extends { currency: string }>(
  rows: T[],
  pick: (r: T) => { amount: number; fee: number; net: number },
): { currency: string; amount: number; fee: number; net: number; count: number }[] {
  const map = new Map<string, { currency: string; amount: number; fee: number; net: number; count: number }>();
  for (const r of rows) {
    const v = pick(r);
    const cur = map.get(r.currency) ?? { currency: r.currency, amount: 0, fee: 0, net: 0, count: 0 };
    cur.amount += v.amount;
    cur.fee += v.fee;
    cur.net += v.net;
    cur.count++;
    map.set(r.currency, cur);
  }
  return [...map.values()];
}

/** Compact "label / value" stats row (Polaris-like). */
export function StatStrip({ items, caption }: { items: { label: string; value: ReactNode; hint?: ReactNode }[]; caption?: ReactNode }) {
  return (
    <div className="border-b border-line bg-surface px-4 py-3">
      {caption ? <p className="mb-2 text-xs text-subdued">{caption}</p> : null}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:flex sm:flex-wrap">
        {items.map((it, i) => (
          <div key={i} className="min-w-0">
            <dt className="text-xs text-subdued">{it.label}</dt>
            <dd className="text-sm font-semibold text-ink tnum">{it.value}</dd>
            {it.hint ? <dd className="text-xs text-subdued">{it.hint}</dd> : null}
          </div>
        ))}
      </dl>
    </div>
  );
}

/* ------------------------------------------------------------------ page header */

/**
 * "Cập nhật 3 phút trước" for a page subtitle: when the page's main list was read from Shopify (its cache-fill
 * time, `fetchedAt`), so the team knows how fresh the figures are next to the Refresh button. Nothing on failure.
 * Render it in <Suspense fallback={<SubtitleLine />}> so the header keeps its height while the list loads.
 */
export async function DataUpdatedAt({
  data,
  lang,
  timeZone,
}: {
  data: Promise<{ ok: true; data: { fetchedAt: string } } | { ok: false }>;
  lang: Locale;
  timeZone: string;
}) {
  const res = await data;
  return res.ok ? <UpdatedAt at={res.data.fetchedAt} lang={lang} timeZone={timeZone} /> : null;
}

/** Empty subtitle-high line (Suspense fallback of DataUpdatedAt). */
export function SubtitleLine() {
  return <span className="block h-5" aria-hidden />;
}

/* ------------------------------------------------------------------ links */

/** Order cell linking to the orders feature: /[lang]/s/<store>/orders/<numeric id>. */
export function OrderLink({ base, order }: { base: string; order: { id: string; name: string } | null }) {
  if (!order) return <span className="text-faint">—</span>;
  return (
    <Link href={`${base}/orders/${order.id}`} className="relative z-10 font-medium text-accent hover:underline">
      {order.name}
    </Link>
  );
}

/* ------------------------------------------------------------------ skeletons */

export function FiltersSkeleton() {
  return (
    <div className="flex items-center gap-2 border-b border-line p-2">
      <Skeleton className="h-7 w-24 rounded-lg" />
      <Skeleton className="h-7 w-28 rounded-lg" />
    </div>
  );
}

export function TableCardSkeleton({ rows = 8, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <Card padded={false}>
      <FiltersSkeleton />
      <SkeletonTable rows={rows} cols={cols} />
    </Card>
  );
}

export function StatsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <Card>
      <div className="flex flex-wrap gap-8" aria-busy="true">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="flex flex-col gap-2">
            <Skeleton className="h-2.5 w-20" />
            <Skeleton className="h-5 w-28" />
          </div>
        ))}
      </div>
    </Card>
  );
}

export function PageHeaderSkeleton({ actions = 1 }: { actions?: number }) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <Skeleton className="h-6 w-40" />
      <div className="flex-1" />
      {Array.from({ length: actions }, (_, i) => (
        <Skeleton key={i} className="h-8 w-28 rounded-lg" />
      ))}
    </div>
  );
}

export function PageSkeleton({ children, actions = 1 }: { children: ReactNode; actions?: number }) {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-5 sm:px-6" aria-busy="true">
      <PageHeaderSkeleton actions={actions} />
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ PayPal errors */

/** Banner with a specific explanation for PayPal REST failures (codes from lib/paypal/client.ts). */
export function PaypalErrorBanner({ error, lang }: { error: { code: string; message: string }; lang: Locale }) {
  const t = paypalMessages[lang] as Record<string, string>;
  const template = t[`err_${error.code}`] ?? t.err_generic;
  return (
    <div className="p-4">
      <Banner tone="critical" title={paypalMessages[lang].errorTitle}>
        <p>{fmt(template, { detail: error.message })}</p>
        {error.code === "forbidden" || error.code === "unauthorized" ? (
          <p className="mt-1 text-xs text-subdued">{error.message}</p>
        ) : null}
      </Banner>
    </div>
  );
}
