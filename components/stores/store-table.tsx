import { io } from "next/cache";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Change } from "@/components/analytics/ui";
import { TransitionLink } from "@/components/client/filters";
import { DateRangeControl } from "@/components/date-range-control";
import { errorMessage, RetryFailed, statusExplanation, StatusRemedy } from "@/components/store-gate";
import { IconArrowDown, IconArrowUp } from "@/components/ui/icons";
import { InfoTip } from "@/components/ui/info-tip";
import { hrefWith } from "@/components/ui/nav";
import { Badge, cx, Skeleton, stretchedLink } from "@/components/ui/primitives";
import { groupByAdmin, hasAdminEmails } from "@/lib/admin-groups";
import { addDays, formatRangeLabel, resolveRange, type ResolvedRange } from "@/lib/date-range";
import { formatCalendarDate, formatMoney, formatNumber, formatPercent, formatTimeZone } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { statusMessages } from "@/lib/i18n/messages/status";
import { storesMessages } from "@/lib/i18n/messages/stores";
import { isDemoStore } from "@/lib/shopify/demo";
import {
  DISPUTE_RATE_AMBER,
  DISPUTE_RATE_RED,
  disputeRateTone,
  HOME_DEFAULTS,
  HOME_PRESETS,
  loadStatus,
  loadStoreAttention,
  loadStoreOverview,
  settledWithin,
  STALE_FULFILLMENT_DAYS,
  STALE_PAYMENT_FILTERS,
  totalsByCurrency,
  type KpiFailure,
  type Metric,
  type StoreAttention,
  type StoreOverview,
  type TotalCell,
} from "@/lib/shopify/overview";
import type { StoreStatus } from "@/lib/shopify/status";
import type { PublicStore } from "@/lib/stores/repository";

/**
 * Server components for the home "Stores" table. By default every row is its own <Suspense> boundary in the page,
 * so a slow or broken store never holds the others back, and rows are grouped by login email. Sorting by a KPI
 * (?sort=) is opt-in: only then the table waits for every store and renders one flat, ranked list. Rows, the totals
 * footer and the KPI strip share data through the React.cache'd `loadStoreOverview` / `loadStoreAttention`.
 */

export type HomeRangeParams = { range: string; from: string; to: string; compare: string };

/** Store, Status, then the five KPIs. The shop's plan, currency and time zone sit on the store's domain line. */
export const STORE_TABLE_COLUMNS = 7;

/*
 * Two layouts from the same markup, picked by the width of the card (the `@container` around the <table> in
 * app/[lang]/(app)/page.tsx), not of the viewport, because the sidebar takes 240px from md up.
 * - From 60rem (`@min-[60rem]`) up: a table. It needs about 955px (the long AOV header wraps), which the card has
 *   from a 1280px window (a 1920px laptop at 150 %), scrollbar included.
 * - Below that (`@max-[60rem]:`): every row is a card. The store comes first (its status at the right of its name),
 *   then its KPIs in a grid, 3 columns (5 from 36rem). Each KPI has its own label because the header row is hidden,
 *   so a phone shows every figure without scrolling sideways. The table elements turn `block`/`grid` there.
 * Keep the breakpoint in sync with the `@max-[60rem]:block` classes in page.tsx.
 */
const cell =
  "h-12 border-b border-line px-3 py-2 align-middle first:pl-4 last:pr-4 " +
  "@max-[60rem]:h-auto @max-[60rem]:min-w-0 @max-[60rem]:border-0 @max-[60rem]:p-0 @max-[60rem]:first:pl-0 @max-[60rem]:last:pr-0";
const kpiCell = cx(cell, "text-right whitespace-nowrap tnum @max-[60rem]:text-left");
/** A row's grid in the card layout. Its cells are grid items, so they need no `display` of their own. */
const cardGrid =
  "@max-[60rem]:grid @max-[60rem]:grid-cols-3 @max-[60rem]:gap-x-3 @max-[60rem]:gap-y-2 @max-[60rem]:px-4 @max-[60rem]:py-3 @xl:@max-[60rem]:grid-cols-5";
const cardRow = cx(cardGrid, "@max-[60rem]:border-b @max-[60rem]:border-line @max-[60rem]:last:border-b-0");
/** A cell that takes a whole line of the card. */
const cardFull = "@max-[60rem]:col-span-full";
/** A cell only the table shows; the card shows its content elsewhere. */
const tableOnly = "@max-[60rem]:hidden";
/** The <tbody>/<tfoot> class of the card layout (the table itself is `@max-[60rem]:block` in page.tsx). */
export const STORE_TABLE_SECTION = "@max-[60rem]:block";
/** Above the stretched row link (z-0): anything inside a row that is clickable on its own. */
const aboveLink = "relative z-[1]";

/** Anchor of a store's row (the KPI strip's "N stores not ready" chip jumps to the first one). */
export function storeRowId(storeId: string): string {
  return `store-${storeId}`;
}

/* ------------------------------------------------------------------ view: sort + hide idle (URL) */

/** Sortable KPI columns: ?sort=<key>&dir=asc|desc. No sort = the default grouped, streaming table. */
export const HOME_SORT_KEYS = ["sales", "orders", "aov", "sessions", "cr"] as const;
export type HomeSortKey = (typeof HOME_SORT_KEYS)[number];
export type HomeView = { sort: HomeSortKey | null; dir: "asc" | "desc"; hideIdle: boolean };
/** ?hide=idle hides the stores with no orders in the period (not-ready stores always stay). */
export const HIDE_PARAM = "hide";
export const HIDE_IDLE = "idle";

type SearchParams = Record<string, string | string[] | undefined>;
/** The home page's path and current search params, for the sort / toggle links. */
export type HomeNav = { path: string; sp: SearchParams };

const firstOf = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseHomeView(sp: SearchParams): HomeView {
  const sort = firstOf(sp.sort);
  return {
    sort: (HOME_SORT_KEYS as readonly string[]).includes(sort ?? "") ? (sort as HomeSortKey) : null,
    dir: firstOf(sp.dir) === "asc" ? "asc" : "desc",
    hideIdle: firstOf(sp[HIDE_PARAM]) === HIDE_IDLE,
  };
}

/* ------------------------------------------------------------------ header */

type KpiKey = "totalSales" | "orders" | "aov" | "sessions" | "conversion";
const KPI_KEYS: readonly KpiKey[] = ["totalSales", "orders", "aov", "sessions", "conversion"];
const SORT_OF: Record<KpiKey, HomeSortKey> = { totalSales: "sales", orders: "orders", aov: "aov", sessions: "sessions", conversion: "cr" };

export function kpiLabel(lang: Locale, kpi: KpiKey): string {
  const t = storesMessages[lang];
  return { totalSales: t.colTotalSales, orders: t.colOrders, aov: t.colAov, sessions: t.colSessions, conversion: t.colConversion }[kpi];
}

/** The label of a sort key, for the toolbar's sort menu. */
export function sortLabel(lang: Locale, key: HomeSortKey): string {
  const kpi = (Object.keys(SORT_OF) as KpiKey[]).find((k) => SORT_OF[k] === key) ?? "totalSales";
  return kpi === "aov" ? storesMessages[lang].colAovShort : kpiLabel(lang, kpi);
}

const thClass = "h-9 border-b border-line bg-surface-muted px-3 text-xs font-medium text-subdued first:pl-4 last:pr-4";

export function StoreTableHead({ lang, view, nav }: { lang: Locale; view: HomeView; nav: HomeNav }) {
  const t = storesMessages[lang];
  return (
    // hidden in the card layout, where every KPI carries its own label (KpiLabel) and the toolbar has the sort menu
    <thead className="@max-[60rem]:hidden">
      <tr>
        <th scope="col" className={cx(thClass, "min-w-60 text-left whitespace-nowrap")}>
          {t.colStore}
        </th>
        <th scope="col" className={cx(thClass, "text-left whitespace-nowrap")}>
          {t.colStatus}
        </th>
        {KPI_KEYS.map((kpi) => (
          <SortableTh key={kpi} lang={lang} kpi={kpi} view={view} nav={nav} />
        ))}
      </tr>
    </thead>
  );
}

/**
 * A KPI column header: a link that sorts by it (highest first; again = lowest first), aria-sort on the active one.
 * The AOV header may wrap to two lines: it is the widest header and would otherwise set the table's minimum width.
 */
function SortableTh({ lang, kpi, view, nav }: { lang: Locale; kpi: KpiKey; view: HomeView; nav: HomeNav }) {
  const t = storesMessages[lang];
  const key = SORT_OF[kpi];
  const active = view.sort === key;
  const dir = active && view.dir === "desc" ? "asc" : "desc";
  return (
    <th
      scope="col"
      aria-sort={active ? (view.dir === "asc" ? "ascending" : "descending") : undefined}
      className={cx(thClass, "text-right", kpi === "aov" ? "min-w-[6.5rem] leading-4 whitespace-normal" : "whitespace-nowrap")}
    >
      {/* the arrow hangs in the cell's left padding, so sorting never widens the column (or the table) */}
      <TransitionLink
        href={hrefWith(nav.path, nav.sp, { sort: key, dir })}
        className={cx(
          "relative inline-block rounded text-right hover:text-ink focus-visible:outline-2 focus-visible:outline-accent",
          active && "text-ink",
        )}
      >
        <span className="sr-only">{t.sortBy} </span>
        {kpiLabel(lang, kpi)}
        {active ? (
          <span className="absolute top-0.5 right-full mr-0.5">
            {view.dir === "asc" ? <IconArrowUp size={12} /> : <IconArrowDown size={12} />}
          </span>
        ) : null}
      </TransitionLink>
    </th>
  );
}

/** A KPI's name above its value, shown only in the card layout. AOV is abbreviated there (the full name is read out). */
function KpiLabel({ lang, kpi }: { lang: Locale; kpi: KpiKey }) {
  const t = storesMessages[lang];
  const full = kpiLabel(lang, kpi);
  return (
    <span className="mb-0.5 hidden truncate text-xs leading-4 font-normal text-subdued @max-[60rem]:block">
      {kpi === "aov" ? (
        <>
          <span aria-hidden>{t.colAovShort}</span>
          <span className="sr-only">{full}</span>
        </>
      ) : (
        full
      )}
    </span>
  );
}

/* ------------------------------------------------------------------ status */

/** A ready store: a quiet dot, so the few not-ready stores (red badge) stand out and the KPIs keep the eye. */
function ReadyStatus({ lang }: { lang: Locale }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs leading-4 whitespace-nowrap text-subdued">
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-positive" />
      {statusMessages[lang].ready}
    </span>
  );
}

function NotReadyStatus({ lang }: { lang: Locale }) {
  return (
    <Badge tone="critical" progress="incomplete">
      {statusMessages[lang].notReady}
    </Badge>
  );
}

/* ------------------------------------------------------------------ date range (toolbar above the table) */

/** How long the period picker waits for slow store probes before choosing its time zone without them. */
const ZONE_WAIT_MS = 1500;

/**
 * Date range + comparison picker. Presets are time-zone agnostic; custom dates and the comparison
 * label are resolved in the stores' time zone (the shared one, else the first ready store's).
 * It never waits for the slowest store: see `firstReadyZone`.
 */
export async function HomeRangeControl({ lang, storeIds, rp }: { lang: Locale; storeIds: string[]; rp: HomeRangeParams }) {
  const tz = await firstReadyZone(
    storeIds.map((id) => loadStatus(id)),
    ZONE_WAIT_MS,
  );
  await io();
  const range = resolveRange(
    { range: rp.range || undefined, from: rp.from || undefined, to: rp.to || undefined, compare: rp.compare || undefined },
    tz,
    new Date(),
    HOME_DEFAULTS,
  );
  return <DateRangeControl lang={lang} range={range} today={range.today} withComparison presets={HOME_PRESETS} />;
}

/**
 * Time zone of the first store (in list order) whose status is ready. Decided as soon as every store
 * before that one has answered — the same result as waiting for all of them — but once `waitMs` has
 * passed, the first ready store among those that HAVE answered wins (UTC if none), so one stalled
 * *.myshopify.com probe (token mint retries ≈ 20 s) never keeps the picker on its skeleton.
 * The probes keep running for the rows, which share them through React.cache.
 */
function firstReadyZone(statuses: Promise<StoreStatus>[], waitMs: number): Promise<string> {
  if (!statuses.length) return Promise.resolve("UTC");
  return new Promise((resolve) => {
    const answered: (StoreStatus | null | undefined)[] = statuses.map(() => undefined); // null = threw
    const timer = setTimeout(() => decide(true), waitMs);
    const done = (tz: string) => {
      clearTimeout(timer);
      resolve(tz);
    };
    function decide(deadline: boolean) {
      for (const s of answered) {
        if (s === undefined && !deadline) return; // an earlier store may still turn out ready
        if (s?.ok) return done(s.shop.ianaTimezone);
      }
      done("UTC");
    }
    statuses.forEach((p, i) =>
      p.then(
        (s) => {
          answered[i] = s;
          decide(false);
        },
        () => {
          answered[i] = null;
          decide(false);
        },
      ),
    );
  });
}

export function HomeRangeControlSkeleton() {
  return (
    <div className="flex items-center gap-2" aria-hidden>
      <div className="skeleton h-8 w-28 rounded-lg" />
      <div className="skeleton h-8 w-44 rounded-lg" />
    </div>
  );
}

/* ------------------------------------------------------------------ store cell */

const AVATAR_TONES = [
  "bg-badge-info text-badge-info-ink",
  "bg-badge-success text-badge-success-ink",
  "bg-badge-attention text-badge-attention-ink",
  "bg-badge-warning text-badge-warning-ink",
  "bg-badge-neutral text-badge-neutral-ink",
];

function avatarTone(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return AVATAR_TONES[Math.abs(h) % AVATAR_TONES.length];
}

/** "GMT−8" from "GMT−8 · Los Angeles": the row's meta line only has room for the offset. */
function zoneOffset(timeZone: string, lang: Locale, at: string): string {
  return formatTimeZone(timeZone, lang, at).split(" · ")[0];
}

function StoreCell({
  lang,
  store,
  name,
  href,
  missingScopes = [],
  shop,
  status,
  attention,
}: {
  lang: Locale;
  store: PublicStore;
  name: string;
  href?: string;
  missingScopes?: string[];
  /** The shop's plan, currency and time zone offset, once its status is loaded (they have no columns of their own). */
  shop?: { plan: string; currency: string; zone: string };
  /** The store's status, shown here in the card layout only (the table has a Status column). */
  status?: ReactNode;
  /** The "Needs attention" chips (streamed in their own Suspense). */
  attention?: ReactNode;
}) {
  const t = storesMessages[lang];
  const shown = missingScopes.slice(0, 3);
  return (
    <td className={cx(cell, "min-w-60", cardFull)}>
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={cx("grid size-8 shrink-0 place-items-center rounded-lg text-[13px] font-bold", avatarTone(store.id))}
        >
          {name.slice(0, 1).toUpperCase()}
        </span>
        {/* max-w-72 in the table: a long domain or email truncates instead of widening the column */}
        <div className="min-w-0 flex-1 @min-[60rem]:max-w-72">
          <div className="flex items-center gap-1.5">
            {href ? (
              <Link
                href={href}
                className={cx(
                  "truncate font-semibold text-ink hover:underline focus-visible:outline-2 focus-visible:outline-accent",
                  stretchedLink,
                )}
                aria-label={fmt(t.openStore, { name })}
              >
                {name}
              </Link>
            ) : (
              <span className="truncate font-semibold text-ink">{name}</span>
            )}
            {isDemoStore(store) ? <Badge tone="info">{common[lang].demo}</Badge> : null}
            {status ? <span className="ml-auto shrink-0 pl-1.5 @min-[60rem]:hidden">{status}</span> : null}
          </div>
          <p className="flex text-xs text-subdued">
            <span className="truncate">{store.domain}</span>
            {shop ? (
              // whitespace-pre keeps the leading space; the domain truncates first
              <span className="shrink-0 whitespace-pre">
                {" · "}
                <span className="sr-only">{t.colPlan}: </span>
                {shop.plan}
                {" · "}
                <span className="sr-only">{t.colCurrency}: </span>
                {shop.currency}
                {" · "}
                <span className="sr-only">{t.colTimeZone}: </span>
                {shop.zone}
              </span>
            ) : null}
          </p>
          {store.paypalEmail ? (
            // the PayPal account (SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL) — usually not the login email the rows are grouped by
            <p className="truncate text-xs text-subdued">
              <span className="sr-only">{t.paypalEmail}: </span>
              <span aria-hidden className="font-medium">
                PayPal{" "}
              </span>
              {store.paypalEmail}
            </p>
          ) : null}
          {shown.length ? (
            <ul className={cx(aboveLink, "mt-1 flex flex-wrap gap-1")} aria-label={statusMessages[lang].missingScopesTitle}>
              {shown.map((s) => (
                <li key={s} className={cx(rowChip, "bg-badge-attention text-badge-attention-ink")}>
                  <span className="sr-only">{fmt(t.missingScope, { scope: "" })}</span>
                  {s}
                </li>
              ))}
              {missingScopes.length > shown.length ? (
                <li className={cx(rowChip, "bg-badge-attention text-badge-attention-ink")}>
                  <InfoTip
                    label={statusMessages[lang].missingScopesTitle}
                    trigger={fmt(t.moreScopes, { count: missingScopes.length - shown.length })}
                  >
                    {missingScopes.slice(shown.length).join(", ")}
                  </InfoTip>
                </li>
              ) : null}
            </ul>
          ) : null}
          {attention}
        </div>
      </div>
    </td>
  );
}

/* ------------------------------------------------------------------ needs attention (per row) */

/** Small chips inside a row (missing scopes, disputes, late orders, dispute rate). */
const rowChip = "rounded-md px-1.5 text-[11px] leading-4 font-medium whitespace-nowrap";
const chipTone = {
  critical: "bg-badge-critical text-badge-critical-ink",
  warning: "bg-badge-warning text-badge-warning-ink",
} as const;
const chipLink = "hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent";

/** The orders list's "Tranh chấp" tab: the store's open disputes (the same search as OPEN_DISPUTES_SEARCH). */
export function disputesHref(lang: Locale, storeId: string): string {
  return `/${lang}/s/${storeId}/orders?view=disputes`;
}

/**
 * The orders list filtered like the late-orders count: Unfulfilled view, paid, placed from the oldest late order's
 * day up to the day before the cut-off, oldest first.
 */
export function staleHref(lang: Locale, storeId: string, a: Pick<StoreAttention, "staleOldest" | "staleBefore">): string {
  const to = addDays(a.staleBefore, -1);
  const sp = new URLSearchParams({ view: "unfulfilled" });
  for (const p of STALE_PAYMENT_FILTERS) sp.append("payment", p);
  sp.set("sort", "created_at");
  sp.set("dir", "asc");
  sp.set("range", "custom");
  sp.set("from", a.staleOldest && a.staleOldest <= to ? a.staleOldest : to);
  sp.set("to", to);
  return `/${lang}/s/${storeId}/orders?${sp}`;
}

export function countText(lang: Locale, n: number, atLeast: boolean): string {
  return `${formatNumber(n, lang)}${atLeast ? "+" : ""}`;
}

export function rateText(lang: Locale, rate: number): string {
  return formatPercent(rate, lang, rate < 0.1 ? 2 : 1);
}

/**
 * The row's "Needs attention" chips: open disputes (red), late paid orders (amber), and the dispute rate when it
 * reaches DISPUTE_RATE_AMBER. Each count opens the matching filtered orders list. Its own query and Suspense: the
 * KPIs never wait for it.
 */
async function StoreAttentionChips({ lang, storeId }: { lang: Locale; storeId: string }) {
  const t = storesMessages[lang];
  const res = await loadStoreAttention(storeId);
  if (!res) return null;
  if (!res.ok) {
    return (
      <p className={cx(aboveLink, "mt-1 text-xs text-subdued")}>
        <InfoTip label={t.attention} trigger={t.attentionFailed}>
          {fmt(t.attentionFailedHint, { message: errorMessage(res.error, lang) })}
        </InfoTip>
      </p>
    );
  }
  const a = res.data;
  const tone = disputeRateTone(a.disputeRate);
  if (!a.openDisputes && !a.stale && !tone) return null;
  const n = (x: number) => countText(lang, x, a.atLeast);
  return (
    <ul className={cx(aboveLink, "mt-1 flex flex-wrap gap-1")} aria-label={t.attention}>
      {a.openDisputes ? (
        <li>
          <Link href={disputesHref(lang, storeId)} className={cx(rowChip, chipTone.critical, chipLink, "inline-block")}>
            {a.openDisputes === 1 ? t.disputesOne : fmt(t.disputesMany, { count: n(a.openDisputes) })}
            <span className="sr-only"> — {t.disputesHint}</span>
          </Link>
        </li>
      ) : null}
      {a.stale ? (
        <li>
          <Link href={staleHref(lang, storeId, a)} className={cx(rowChip, chipTone.warning, chipLink, "inline-block")}>
            {a.stale === 1 ? t.staleOne : fmt(t.staleMany, { count: n(a.stale) })}
            <span className="sr-only">
              {" — "}
              {fmt(t.staleHint, {
                days: STALE_FULFILLMENT_DAYS,
                date: a.staleOldest ? formatCalendarDate(a.staleOldest, lang) : "—",
              })}
            </span>
          </Link>
        </li>
      ) : null}
      {tone && a.disputeRate != null ? (
        <li className={cx(rowChip, chipTone[tone])}>
          <InfoTip label={fmt(t.disputeRateLabel, { days: a.rateDays })} trigger={fmt(t.disputeRate, { rate: rateText(lang, a.disputeRate) })}>
            {disputeRateHint(lang, a)}
          </InfoTip>
        </li>
      ) : null}
    </ul>
  );
}

export function disputeRateHint(lang: Locale, a: Pick<StoreAttention, "disputed" | "recentOrders" | "rateDays">): string {
  return fmt(storesMessages[lang].disputeRateHint, {
    disputed: formatNumber(a.disputed, lang),
    orders: formatNumber(a.recentOrders, lang),
    days: a.rateDays,
    amber: formatPercent(DISPUTE_RATE_AMBER, lang, 1),
    red: formatPercent(DISPUTE_RATE_RED, lang, 1),
  });
}

/* ------------------------------------------------------------------ KPI cells */

/**
 * "Compared with Nov 25, 2026 (up to the same time)": what a delta compares against. When the period runs to today
 * the comparison stops at the same time of day (ShopifyQL's period-to-date; countKpis cuts it the same way).
 */
export function compareText(lang: Locale, range: ResolvedRange): string | undefined {
  if (range.compare === "none" || !range.compareFrom || !range.compareTo) return undefined;
  const t = storesMessages[lang];
  const text = fmt(t.comparedWith, { range: formatRangeLabel(range.compareFrom, range.compareTo, lang) });
  return range.includesToday ? `${text} ${t.sameTime}` : text;
}

function Unavailable({ label, note }: { label: string; note?: string }) {
  if (!note) return <span className="text-faint">—</span>;
  return (
    <span className={aboveLink}>
      <InfoTip label={label} trigger={<span className="text-faint">—</span>} align="end">
        {note}
      </InfoTip>
      <span className="sr-only"> ({note})</span>
    </span>
  );
}

/**
 * The delta (▲ 12 %) of a figure. With a known previous value it opens a popover on tap / click / Enter:
 * "Previous period: 1.234 US$ · Compared with Nov 25 (up to the same time)" — reachable on phones and by keyboard.
 */
export function MetricDelta({
  lang,
  metric,
  format,
  compare,
}: {
  lang: Locale;
  metric: Metric;
  format: (n: number) => string;
  compare?: string;
}) {
  const t = storesMessages[lang];
  const change = <Change change={metric.change} value={metric.value} previous={metric.previous} lang={lang} />;
  if (metric.previous == null) return change;
  return (
    <InfoTip label={t.previousPeriod} trigger={change} align="end">
      {fmt(t.previousValue, { value: format(metric.previous) })}
      {compare ? (
        <>
          <br />
          <span className="text-subdued">{compare}</span>
        </>
      ) : null}
    </InfoTip>
  );
}

/** "*" after a total that leaves some stores out; the reason opens on tap / click. */
export function PartialMark({ lang, note }: { lang: Locale; note: string }) {
  return (
    <span className={cx(aboveLink, "ml-0.5")}>
      <InfoTip label={storesMessages[lang].partialMark} trigger={<span className="text-subdued">*</span>} align="end">
        {note}
      </InfoTip>
    </span>
  );
}

function KpiValue({
  lang,
  label,
  metric,
  format,
  withDelta,
  note,
  partial,
  suffix,
  compare,
}: {
  lang: Locale;
  /** The column's name (names the popovers). */
  label: string;
  metric: Metric | null | undefined;
  format: (n: number) => string;
  withDelta: boolean;
  /** Why the figure is missing or how it was counted: opens from the value on tap / click. */
  note?: string;
  partial?: string;
  suffix?: string;
  compare?: string;
}) {
  if (!metric || metric.value == null) return <Unavailable label={label} note={note} />;
  const value = (
    <>
      {format(metric.value)}
      {suffix}
    </>
  );
  return (
    <div className="flex flex-col items-end gap-0.5 @max-[60rem]:items-start">
      <span className="font-medium text-ink">
        {note ? (
          <span className={aboveLink}>
            <InfoTip label={label} trigger={value} align="end">
              {note}
            </InfoTip>
          </span>
        ) : (
          value
        )}
        {partial ? <PartialMark lang={lang} note={partial} /> : null}
      </span>
      {withDelta ? (
        // "from 0" instead of "—" when the comparison value is 0 (e.g. Today vs the same hours yesterday)
        <span className={aboveLink}>
          <MetricDelta lang={lang} metric={metric} format={format} compare={compare} />
        </span>
      ) : null}
    </div>
  );
}

function qlNote(lang: Locale, failure: KpiFailure | null, plan: string): string | undefined {
  if (!failure) return undefined;
  const t = storesMessages[lang];
  const base = fmt(t.qlFailed, { message: errorMessage(failure, lang) });
  return plan === "Basic" ? `${base} ${t.qlBasicHint}` : base;
}

/* ------------------------------------------------------------------ login email groups (default) */

/**
 * The table body: one <tbody> per login email of the store owner's Shopify account (SHOPIFY_STORE_<KEY>_LOGIN_EMAIL;
 * sorted by email, stores without one last), each headed by its email, every row still its own <Suspense>
 * boundary. No headers while no store has a login email.
 * With ?hide=idle a group whose rows all came back empty (every store idle) collapses, header included — CSS on the
 * rows' `data-store-row`, so it also works while the other rows stream — and the header's count says how many of
 * the group's stores are shown once they are all in (ShownCount).
 */
export function GroupedStoreRows({ lang, stores, rp, view }: { lang: Locale; stores: PublicStore[]; rp: HomeRangeParams; view: HomeView }) {
  const groups = groupByAdmin(stores, (s) => s.loginEmail);
  const headed = hasAdminEmails(groups);
  return groups.map((g, i) => (
    <tbody
      key={g.email?.toLowerCase() ?? ""}
      className={cx(STORE_TABLE_SECTION, view.hideIdle && "not-has-[>tr[data-store-row]]:hidden")}
    >
      {headed ? (
        <LoginGroupRow
          lang={lang}
          email={g.email}
          first={i === 0}
          count={
            view.hideIdle ? (
              // no count while the rows load: rows that turn out idle drop out, so the full count would overstate
              <Suspense fallback={<span aria-hidden className="skeleton inline-block h-2.5 w-14 align-middle" />}>
                <ShownCount lang={lang} stores={g.items} rp={rp} />
              </Suspense>
            ) : (
              storeCount(lang, g.items.length)
            )
          }
        />
      ) : null}
      {g.items.map((store) => (
        <Suspense key={store.id} fallback={<StoreRowSkeleton lang={lang} store={store} />}>
          <StoreRow lang={lang} store={store} rp={rp} hideIdle={view.hideIdle} />
        </Suspense>
      ))}
    </tbody>
  ));
}

function storeCount(lang: Locale, count: number): string {
  const t = storesMessages[lang];
  return count === 1 ? t.countOne : fmt(t.countMany, { count });
}

/** "2 of 4 stores": a group's count with ?hide=idle, once every one of its stores is in (its own Suspense). */
async function ShownCount({ lang, stores, rp }: { lang: Locale; stores: PublicStore[]; rp: HomeRangeParams }) {
  const shown = (await allOverviews(stores, rp)).filter((o) => o === null || !isIdle(o)).length;
  return shown === stores.length ? storeCount(lang, shown) : fmt(storesMessages[lang].countShown, { shown, count: stores.length });
}

/** `count`: "4 stores" (storeCount), or ShownCount in its Suspense with ?hide=idle. */
function LoginGroupRow({ lang, email, count, first }: { lang: Locale; email: string | null; count: ReactNode; first: boolean }) {
  const t = storesMessages[lang];
  return (
    <tr className="@max-[60rem]:block">
      <th
        scope="rowgroup"
        colSpan={STORE_TABLE_COLUMNS}
        className={cx(
          "h-9 border-b border-line bg-surface-muted px-4 text-left text-[13px] font-normal @max-[60rem]:flex @max-[60rem]:items-center",
          !first && "border-t",
        )}
      >
        {/* sticky: stays in view if the table ever scrolls sideways */}
        <span className="sticky left-4 inline-flex max-w-[calc(100vw-4rem)] min-w-0 items-center gap-2 align-middle">
          <IconMail />
          {email ? <span className="sr-only">{t.loginEmail}: </span> : null}
          <span className={cx("truncate font-semibold", email ? "text-ink" : "text-subdued")}>{email ?? t.loginUnknown}</span>
          <span className="shrink-0 text-xs text-subdued">· {count}</span>
          {email ? null : <span className="hidden truncate text-xs text-subdued sm:inline">· {t.loginUnknownHint}</span>}
        </span>
      </th>
    </tr>
  );
}

function IconMail() {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden className="shrink-0 text-subdued">
      <rect x="2.75" y="4.75" width="14.5" height="10.5" rx="1.75" />
      <path d="m3.5 6 6.5 5 6.5-5" />
    </svg>
  );
}

/* ------------------------------------------------------------------ sorted (opt-in) */

/** The value a sort key ranks a store by (null = unknown: after the known ones). */
function sortValue(o: StoreOverview, key: HomeSortKey): number | null {
  if (!o.ok || !o.kpis) return null;
  const k = o.kpis;
  const m = { sales: k.totalSales, orders: k.orders, aov: k.aov, sessions: k.sessions, cr: k.conversion }[key];
  return m?.value ?? null;
}

const MONEY_SORTS: ReadonlySet<HomeSortKey> = new Set(["sales", "aov"]);

/**
 * Stores ranked by a KPI: known values first (by `dir`), then stores without the figure, then not-ready stores.
 * Money is never compared across currencies: for sales and AOV the stores are ranked within their currency, the
 * currency with the most stores first.
 */
function sortStores(stores: PublicStore[], overviews: StoreOverview[], view: HomeView & { sort: HomeSortKey }): PublicStore[] {
  const key = view.sort;
  const perCurrency = new Map<string, number>();
  for (const o of overviews) if (o.ok) perCurrency.set(o.status.shop.currencyCode, (perCurrency.get(o.status.shop.currencyCode) ?? 0) + 1);
  const currencyOrder = [...perCurrency].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
  const rows = stores.map((store, i) => {
    const o = overviews[i];
    const value = sortValue(o, key);
    return {
      store,
      value,
      rank: !o.ok ? 2 : value == null ? 1 : 0,
      currency: o.ok && MONEY_SORTS.has(key) ? currencyOrder.indexOf(o.status.shop.currencyCode) : 0,
      name: (store.label ?? (o.ok ? o.status.shop.name : null) ?? store.domain).toLowerCase(),
    };
  });
  const sign = view.dir === "asc" ? 1 : -1;
  rows.sort(
    (a, b) =>
      a.rank - b.rank ||
      (a.rank === 0 ? a.currency - b.currency || sign * ((a.value ?? 0) - (b.value ?? 0)) : 0) ||
      a.name.localeCompare(b.name),
  );
  return rows.map((r) => r.store);
}

/**
 * The opt-in sorted table (?sort=): one flat <tbody> ranked by the chosen KPI, no email headers. It has to wait for
 * every store (one Suspense in the page, StoreRowsSkeleton meanwhile); the rows' "Needs attention" chips still stream.
 */
export async function SortedStoreRows({
  lang,
  stores,
  rp,
  view,
}: {
  lang: Locale;
  stores: PublicStore[];
  rp: HomeRangeParams;
  view: HomeView & { sort: HomeSortKey };
}) {
  const overviews = await Promise.all(stores.map((s) => loadStoreOverview(s.id, rp.range, rp.from, rp.to, rp.compare)));
  return (
    <tbody className={STORE_TABLE_SECTION}>
      {sortStores(stores, overviews, view).map((store) => (
        <StoreRow key={store.id} lang={lang} store={store} rp={rp} hideIdle={view.hideIdle} />
      ))}
    </tbody>
  );
}

export function StoreRowsSkeleton({ lang, stores }: { lang: Locale; stores: PublicStore[] }) {
  return (
    <tbody className={STORE_TABLE_SECTION}>
      {stores.map((store) => (
        <StoreRowSkeleton key={store.id} lang={lang} store={store} />
      ))}
    </tbody>
  );
}

/* ------------------------------------------------------------------ rows */

/** No order in the period (?hide=idle hides these). Unknown figures and not-ready stores never count as idle. */
export function isIdle(o: StoreOverview): boolean {
  return o.ok && o.kpis?.orders?.value === 0;
}

/**
 * A row while its store loads. It and both kinds of StoreRow carry `data-store-row`: with ?hide=idle a group's
 * <tbody> with none left (every row returned null) collapses with its header (GroupedStoreRows).
 */
export function StoreRowSkeleton({ lang, store }: { lang: Locale; store: PublicStore }) {
  return (
    <tr data-store-row aria-busy="true" className={cardRow}>
      <StoreCell lang={lang} store={store} name={store.label ?? store.id} />
      <td className={cx(cell, tableOnly)}>
        <Skeleton className="h-5 w-16 rounded-lg" />
      </td>
      {KPI_KEYS.map((kpi) => (
        <td key={kpi} className={kpiCell}>
          <KpiLabel lang={lang} kpi={kpi} />
          <Skeleton className="ml-auto w-16 @max-[60rem]:ml-0" />
          <Skeleton className="mt-1.5 ml-auto h-2 w-8 @max-[60rem]:ml-0" />
        </td>
      ))}
    </tr>
  );
}

export async function StoreRow({
  lang,
  store,
  rp,
  hideIdle = false,
}: {
  lang: Locale;
  store: PublicStore;
  rp: HomeRangeParams;
  hideIdle?: boolean;
}) {
  const t = storesMessages[lang];
  const o = await loadStoreOverview(store.id, rp.range, rp.from, rp.to, rp.compare);
  // scroll-mt: the KPI strip's "not ready" chip jumps here; keep the row clear of the sticky top bar
  const anchor = { id: storeRowId(store.id), className: "scroll-mt-20" };

  if (!o.ok) {
    const name = store.label ?? o.status.shop?.name ?? store.domain;
    return (
      <tr id={anchor.id} data-store-row className={cx("[&:last-child>td]:border-b-0", anchor.className, cardRow)}>
        <StoreCell lang={lang} store={store} name={name} status={<NotReadyStatus lang={lang} />} />
        <td className={cx(cell, tableOnly)}>
          <NotReadyStatus lang={lang} />
        </td>
        <td className={cx(cell, "whitespace-normal", cardFull)} colSpan={STORE_TABLE_COLUMNS - 2}>
          <p className="max-w-3xl text-subdued">{statusExplanation(o.status, lang)}</p>
          {/* Connect only for credential / domain / scope problems; a frozen store gets its Shopify admin, a timeout Refresh */}
          <StatusRemedy lang={lang} code={o.status.code} storeId={store.id} domain={store.domain} className="mt-0.5 text-[13px]" />
        </td>
      </tr>
    );
  }

  if (hideIdle && isIdle(o)) return null;

  const { status, kpis, range } = o;
  const currency = status.shop.currencyCode;
  const name = store.label ?? status.shop.name;
  const withDelta = range.compare !== "none";
  const compare = compareText(lang, range);
  const money = (n: number) => formatMoney(n, currency, lang);
  const count = (n: number) => formatNumber(n, lang);
  const pct = (n: number) => formatPercent(n, lang, 2);

  let kpiCells: ReactNode;
  if (!kpis) {
    kpiCells = (
      <td className={cx(cell, "whitespace-normal", cardFull)} colSpan={KPI_KEYS.length}>
        <div className={cx(aboveLink, "flex flex-wrap items-center gap-x-3 gap-y-1")}>
          <p className="text-negative">{fmt(t.loadFailed, { message: errorMessage(o.error, lang) })}</p>
          <RetryFailed error={o.error} lang={lang} storeId={store.id} />
        </div>
      </td>
    );
  } else {
    const noReports = kpis.source === "orders_api" ? t.needsReports : undefined;
    const salesNote = noReports ?? qlNote(lang, kpis.salesError, status.shop.plan);
    const sessionsNote =
      noReports ?? (kpis.sessionsError ? fmt(t.sessionsFailed, { message: errorMessage(kpis.sessionsError, lang) }) : undefined);
    const atLeast = kpis.ordersPrecision === "AT_LEAST";
    const orders = kpis.orders?.value ?? null;
    const ordersNote =
      orders == null
        ? salesNote
        : atLeast
          ? fmt(t.ordersAtLeast, { count: count(orders) })
          : kpis.source === "shopifyql" && kpis.ordersFromApi
            ? t.ordersFromApi
            : undefined;
    const kpi = (key: KpiKey, metric: Metric | null, format: (n: number) => string, note?: string, suffix?: string) => (
      <td className={kpiCell}>
        <KpiLabel lang={lang} kpi={key} />
        <KpiValue
          lang={lang}
          label={kpiLabel(lang, key)}
          metric={metric}
          format={format}
          withDelta={withDelta}
          note={note}
          suffix={suffix}
          compare={compare}
        />
      </td>
    );
    kpiCells = (
      <>
        {kpi("totalSales", kpis.totalSales, money, salesNote)}
        {kpi("orders", kpis.orders, count, ordersNote, atLeast ? "+" : undefined)}
        {kpi("aov", kpis.aov, money, salesNote)}
        {kpi("sessions", kpis.sessions, count, sessionsNote)}
        {kpi("conversion", kpis.conversion, pct, sessionsNote)}
      </>
    );
  }

  return (
    <tr
      id={anchor.id}
      data-store-row
      className={cx("group relative hover:bg-surface-hover [&:last-child>td]:border-b-0", anchor.className, cardRow)}
    >
      <StoreCell
        lang={lang}
        store={store}
        name={name}
        href={`/${lang}/s/${store.id}/orders`}
        missingScopes={status.missingScopes}
        shop={{ plan: status.shop.plan, currency, zone: zoneOffset(status.shop.ianaTimezone, lang, range.today) }}
        status={<ReadyStatus lang={lang} />}
        attention={
          // after the KPIs: the row never waits for these counts (nor they for the KPIs, see loadStoreAttention)
          <Suspense fallback={null}>
            <StoreAttentionChips lang={lang} storeId={store.id} />
          </Suspense>
        }
      />
      <td className={cx(cell, tableOnly)}>
        <ReadyStatus lang={lang} />
      </td>
      {kpiCells}
    </tr>
  );
}

/* ------------------------------------------------------------------ totals footer */

/**
 * How long the totals (footer and KPI strip) wait for the stores. A store that hasn't answered by then (a throttled
 * ShopifyQL request can stall for 12 s) is left out and the totals are marked partial, instead of holding back
 * every total for the slowest store. Its row still streams in on its own.
 */
export const TOTALS_WAIT_MS = 4000;

/** The overviews of every store that answered within TOTALS_WAIT_MS, and how many didn't. */
export async function overviewsWithin(stores: PublicStore[], rp: HomeRangeParams) {
  const answered = await settledWithin(
    stores.map((s) => loadStoreOverview(s.id, rp.range, rp.from, rp.to, rp.compare)),
    TOTALS_WAIT_MS,
  );
  const overviews = answered.filter((o): o is StoreOverview => o !== undefined);
  return { overviews, late: answered.length - overviews.length };
}

/**
 * Every store's overview, however long the slowest takes: the rows' own React.cache'd loads, so no extra request.
 * Only for what must count every store and streams in its own Suspense (the ?hide=idle counts). Null for a load that
 * threw (its row shows the error).
 */
function allOverviews(stores: PublicStore[], rp: HomeRangeParams) {
  return Promise.all(stores.map((s) => loadStoreOverview(s.id, rp.range, rp.from, rp.to, rp.compare).catch(() => null)));
}

/** "16 stores with no orders in this period are hidden" (?hide=idle): counts every store, late ones included. */
async function IdleHiddenNote({ lang, stores, rp }: { lang: Locale; stores: PublicStore[]; rp: HomeRangeParams }) {
  const t = storesMessages[lang];
  const idle = (await allOverviews(stores, rp)).filter((o) => o !== null && isIdle(o)).length;
  if (!idle) return null;
  return <p>{idle === 1 ? t.idleHiddenOne : fmt(t.idleHiddenMany, { count: idle })}</p>;
}

/** The note behind a total's "*": some stores have no figure for it, and/or some hadn't answered yet. */
export function partialNote(lang: Locale, c: TotalCell, late: number): string | undefined {
  const t = storesMessages[lang];
  const parts = [c.partial ? t.partialTotal : null, late ? fmt(t.lateStores, { count: late }) : null].filter(Boolean);
  return parts.length ? parts.join(" ") : undefined;
}

/** The comparison every ready store's delta uses (the first one's: their dates differ by at most a day across zones). */
export function firstCompareText(lang: Locale, overviews: StoreOverview[]): string | undefined {
  const first = overviews.find((o) => o.ok);
  return first?.ok ? compareText(lang, first.range) : undefined;
}

export async function StoreTotals({ lang, stores, rp, view }: { lang: Locale; stores: PublicStore[]; rp: HomeRangeParams; view: HomeView }) {
  const t = storesMessages[lang];
  const { overviews, late } = await overviewsWithin(stores, rp);
  const groups = totalsByCurrency(overviews);
  const zones = new Set(overviews.flatMap((o) => (o.ok ? [o.status.shop.ianaTimezone] : [])));
  const withDelta = overviews.some((o) => o.ok && o.range.compare !== "none");
  const compare = firstCompareText(lang, overviews);
  if (!groups.length && zones.size < 2 && !view.hideIdle) return null;

  const total = (kpi: KpiKey, c: TotalCell, format: (n: number) => string) => (
    <td className={cx(kpiCell, "border-t border-line-strong bg-surface-muted font-semibold")}>
      <KpiLabel lang={lang} kpi={kpi} />
      <KpiValue
        lang={lang}
        label={kpiLabel(lang, kpi)}
        metric={c.metric}
        format={format}
        withDelta={withDelta}
        partial={partialNote(lang, c, late)}
        compare={compare}
      />
    </td>
  );

  return (
    <tfoot className={STORE_TABLE_SECTION}>
      {groups.map((g) => {
        const money = (n: number) => formatMoney(n, g.currency, lang);
        const count = (n: number) => formatNumber(n, lang);
        return (
          <tr key={g.currency} className={cx(cardGrid, "@max-[60rem]:border-t @max-[60rem]:border-line-strong @max-[60rem]:bg-surface-muted")}>
            <th
              scope="row"
              colSpan={STORE_TABLE_COLUMNS - KPI_KEYS.length}
              className={cx(cell, "border-t border-line-strong bg-surface-muted text-left font-semibold text-ink", cardFull)}
            >
              {fmt(t.totalFor, { currency: g.currency })}
              <span className="ml-2 text-xs font-normal text-subdued">{fmt(t.totalStores, { count: g.stores })}</span>
            </th>
            {total("totalSales", g.totalSales, money)}
            {total("orders", g.orders, count)}
            {total("aov", g.aov, money)}
            {total("sessions", g.sessions, count)}
            {total("conversion", g.conversion, (n) => formatPercent(n, lang, 2))}
          </tr>
        );
      })}
      {zones.size > 1 || view.hideIdle ? (
        // a block in the card layout, so the notes wrap to the card's width instead of the table's; no row while it
        // has no note (the hidden-stores note streams in once every store is in, and may have nothing to say)
        <tr className="not-has-[p]:hidden @max-[60rem]:block">
          <td colSpan={STORE_TABLE_COLUMNS} className="px-4 py-2 text-xs text-subdued @max-[60rem]:block">
            {view.hideIdle ? (
              // not the bounded `overviews` above: a store that answered after TOTALS_WAIT_MS is hidden too
              <Suspense fallback={null}>
                <IdleHiddenNote lang={lang} stores={stores} rp={rp} />
              </Suspense>
            ) : null}
            {zones.size > 1 ? <p>{t.tzNote}</p> : null}
          </td>
        </tr>
      ) : null}
    </tfoot>
  );
}
