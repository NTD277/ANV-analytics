import { io } from "next/cache";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Change } from "@/components/analytics/ui";
import { DateRangeControl } from "@/components/date-range-control";
import { errorMessage, statusExplanation } from "@/components/store-gate";
import { Badge, cx, Skeleton, stretchedLink, Th } from "@/components/ui/primitives";
import { groupByAdmin, hasAdminEmails } from "@/lib/admin-groups";
import { resolveRange } from "@/lib/date-range";
import { formatMoney, formatNumber, formatPercent } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { statusMessages } from "@/lib/i18n/messages/status";
import { storesMessages } from "@/lib/i18n/messages/stores";
import { isDemoStore } from "@/lib/shopify/demo";
import {
  HOME_DEFAULTS,
  HOME_PRESETS,
  loadStatus,
  loadStoreOverview,
  totalsByCurrency,
  type KpiFailure,
  type Metric,
  type TotalCell,
} from "@/lib/shopify/overview";
import type { StoreStatus } from "@/lib/shopify/status";
import type { PublicStore } from "@/lib/stores/repository";

/**
 * Server components for the home "Stores" table. Every row is its own <Suspense> boundary in the
 * page, so a slow or broken store never holds the others back. Rows and the totals footer share
 * data through the React.cache'd `loadStoreOverview`.
 */

export type HomeRangeParams = { range: string; from: string; to: string; compare: string };

/** Store, Status, then the five KPIs. The shop's plan and currency sit on the store's domain line. */
export const STORE_TABLE_COLUMNS = 7;

/*
 * Two layouts from the same markup, picked by the width of the card (the `@container` around the <table> in
 * app/[lang]/(app)/page.tsx), not of the viewport, because the sidebar takes 240px from md up.
 * - From 64rem (`@5xl`) up: a table. It needs about 1000px, which the card has from a ~1300px window.
 * - Below that (`@max-5xl:`): every row is a card. The store comes first (its status at the right of its name),
 *   then its KPIs in a grid, 3 columns (5 from 36rem). Each KPI has its own label because the header row is hidden,
 *   so a phone shows every figure without scrolling sideways. The table elements turn `block`/`grid` there.
 */
const cell =
  "h-12 border-b border-line px-3 py-2 align-middle first:pl-4 last:pr-4 " +
  "@max-5xl:h-auto @max-5xl:min-w-0 @max-5xl:border-0 @max-5xl:p-0 @max-5xl:first:pl-0 @max-5xl:last:pr-0";
const kpiCell = cx(cell, "text-right whitespace-nowrap tnum @max-5xl:text-left");
/** A row's grid in the card layout. Its cells are grid items, so they need no `display` of their own. */
const cardGrid =
  "@max-5xl:grid @max-5xl:grid-cols-3 @max-5xl:gap-x-3 @max-5xl:gap-y-2 @max-5xl:px-4 @max-5xl:py-3 @xl:@max-5xl:grid-cols-5";
const cardRow = cx(cardGrid, "@max-5xl:border-b @max-5xl:border-line @max-5xl:last:border-b-0");
/** A cell that takes a whole line of the card. */
const cardFull = "@max-5xl:col-span-full";
/** A cell only the table shows; the card shows its content elsewhere. */
const tableOnly = "@max-5xl:hidden";

/* ------------------------------------------------------------------ header */

export function StoreTableHead({ lang }: { lang: Locale }) {
  const t = storesMessages[lang];
  return (
    // hidden in the card layout, where every KPI carries its own label (KpiLabel)
    <thead className="@max-5xl:hidden">
      <tr>
        <Th className="min-w-60">{t.colStore}</Th>
        <Th>{t.colStatus}</Th>
        <Th align="right">{t.colTotalSales}</Th>
        <Th align="right">{t.colOrders}</Th>
        <Th align="right">{t.colAov}</Th>
        <Th align="right">{t.colSessions}</Th>
        <Th align="right">{t.colConversion}</Th>
      </tr>
    </thead>
  );
}

type KpiKey = "totalSales" | "orders" | "aov" | "sessions" | "conversion";
const KPI_KEYS: readonly KpiKey[] = ["totalSales", "orders", "aov", "sessions", "conversion"];

/** A KPI's name above its value, shown only in the card layout. AOV is abbreviated there (the full name is read out). */
function KpiLabel({ lang, kpi }: { lang: Locale; kpi: KpiKey }) {
  const t = storesMessages[lang];
  const full = {
    totalSales: t.colTotalSales,
    orders: t.colOrders,
    aov: t.colAov,
    sessions: t.colSessions,
    conversion: t.colConversion,
  }[kpi];
  return (
    <span className="mb-0.5 hidden truncate text-xs leading-4 font-normal text-subdued @max-5xl:block">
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

function StoreCell({
  lang,
  store,
  name,
  href,
  missingScopes = [],
  shop,
  status,
}: {
  lang: Locale;
  store: PublicStore;
  name: string;
  href?: string;
  missingScopes?: string[];
  /** The shop's plan and currency, once its status is loaded (they have no columns of their own). */
  shop?: { plan: string; currency: string };
  /** The store's status, shown here in the card layout only (the table has a Status column). */
  status?: ReactNode;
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
        <div className="min-w-0 flex-1 @5xl:max-w-72">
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
            {status ? <span className="ml-auto shrink-0 pl-1.5 @5xl:hidden">{status}</span> : null}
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
              </span>
            ) : null}
          </p>
          {store.paypalEmail ? (
            // the PayPal account (SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL) — usually not the login email the rows are grouped by
            <p className="truncate text-xs text-subdued">
              <span className="sr-only">{t.paypalEmail}: </span>
              <span aria-hidden className="font-medium text-faint">
                PayPal{" "}
              </span>
              {store.paypalEmail}
            </p>
          ) : null}
          {shown.length ? (
            <ul className="relative z-[1] mt-1 flex flex-wrap gap-1" aria-label={statusMessages[lang].missingScopesTitle}>
              {shown.map((s) => (
                <li
                  key={s}
                  title={fmt(t.missingScope, { scope: s })}
                  className="rounded-md bg-badge-attention px-1.5 text-[11px] leading-4 font-medium text-badge-attention-ink"
                >
                  <span className="sr-only">{fmt(t.missingScope, { scope: "" })}</span>
                  {s}
                </li>
              ))}
              {missingScopes.length > shown.length ? (
                <li
                  title={missingScopes.slice(shown.length).join(", ")}
                  className="rounded-md bg-badge-attention px-1.5 text-[11px] leading-4 font-medium text-badge-attention-ink"
                >
                  {fmt(t.moreScopes, { count: missingScopes.length - shown.length })}
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>
      </div>
    </td>
  );
}

/* ------------------------------------------------------------------ KPI cells */

function Unavailable({ note }: { note?: string }) {
  return (
    <span title={note} className="relative z-[1] text-faint">
      —{note ? <span className="sr-only"> ({note})</span> : null}
    </span>
  );
}

function KpiValue({
  lang,
  metric,
  format,
  withDelta,
  note,
  partial,
  suffix,
}: {
  lang: Locale;
  metric: Metric | null | undefined;
  format: (n: number) => string;
  withDelta: boolean;
  note?: string;
  partial?: string;
  suffix?: string;
}) {
  const t = storesMessages[lang];
  if (!metric || metric.value == null) return <Unavailable note={note} />;
  return (
    <div className="flex flex-col items-end gap-0.5 @max-5xl:items-start">
      <span className={cx("font-medium text-ink", note && "relative z-[1] cursor-help")} title={note}>
        {format(metric.value)}
        {suffix}
        {partial ? (
          <span title={partial} className="relative z-[1] cursor-help text-subdued">
            *<span className="sr-only"> ({partial})</span>
          </span>
        ) : null}
      </span>
      {withDelta ? (
        // "from 0" instead of "—" when the comparison value is 0 (e.g. Today vs the same hours yesterday)
        <span className="relative z-[1]">
          <Change
            change={metric.change}
            value={metric.value}
            previous={metric.previous}
            lang={lang}
            title={metric.previous != null ? fmt(t.previousValue, { value: format(metric.previous) }) : undefined}
          />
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

/* ------------------------------------------------------------------ login email groups */

/**
 * The table body: one <tbody> per login email of the store owner's Shopify account (SHOPIFY_STORE_<KEY>_LOGIN_EMAIL;
 * sorted by email, stores without one last), each headed by its email, every row still its own <Suspense>
 * boundary. No headers while no store has a login email.
 */
export function GroupedStoreRows({ lang, stores, rp }: { lang: Locale; stores: PublicStore[]; rp: HomeRangeParams }) {
  const groups = groupByAdmin(stores, (s) => s.loginEmail);
  const headed = hasAdminEmails(groups);
  return groups.map((g, i) => (
    <tbody key={g.email?.toLowerCase() ?? ""} className="@max-5xl:block">
      {headed ? <LoginGroupRow lang={lang} email={g.email} count={g.items.length} first={i === 0} /> : null}
      {g.items.map((store) => (
        <Suspense key={store.id} fallback={<StoreRowSkeleton lang={lang} store={store} />}>
          <StoreRow lang={lang} store={store} rp={rp} />
        </Suspense>
      ))}
    </tbody>
  ));
}

function LoginGroupRow({ lang, email, count, first }: { lang: Locale; email: string | null; count: number; first: boolean }) {
  const t = storesMessages[lang];
  return (
    <tr className="@max-5xl:block">
      <th
        scope="rowgroup"
        colSpan={STORE_TABLE_COLUMNS}
        className={cx(
          "h-9 border-b border-line bg-surface-muted px-4 text-left text-[13px] font-normal @max-5xl:flex @max-5xl:items-center",
          !first && "border-t",
        )}
      >
        {/* sticky: stays in view if the table ever scrolls sideways */}
        <span className="sticky left-4 inline-flex max-w-[calc(100vw-4rem)] min-w-0 items-center gap-2 align-middle">
          <IconMail />
          {email ? <span className="sr-only">{t.loginEmail}: </span> : null}
          <span className={cx("truncate font-semibold", email ? "text-ink" : "text-subdued")}>{email ?? t.loginUnknown}</span>
          <span className="shrink-0 text-xs text-subdued">· {count === 1 ? t.countOne : fmt(t.countMany, { count })}</span>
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

/* ------------------------------------------------------------------ rows */

export function StoreRowSkeleton({ lang, store }: { lang: Locale; store: PublicStore }) {
  return (
    <tr aria-busy="true" className={cardRow}>
      <StoreCell lang={lang} store={store} name={store.label ?? store.id} />
      <td className={cx(cell, tableOnly)}>
        <Skeleton className="h-5 w-16 rounded-lg" />
      </td>
      {KPI_KEYS.map((kpi) => (
        <td key={kpi} className={kpiCell}>
          <KpiLabel lang={lang} kpi={kpi} />
          <Skeleton className="ml-auto w-16 @max-5xl:ml-0" />
          <Skeleton className="mt-1.5 ml-auto h-2 w-8 @max-5xl:ml-0" />
        </td>
      ))}
    </tr>
  );
}

export async function StoreRow({ lang, store, rp }: { lang: Locale; store: PublicStore; rp: HomeRangeParams }) {
  const t = storesMessages[lang];
  const st = statusMessages[lang];
  const o = await loadStoreOverview(store.id, rp.range, rp.from, rp.to, rp.compare);

  if (!o.ok) {
    const name = store.label ?? o.status.shop?.name ?? store.domain;
    return (
      <tr className={cx("[&:last-child>td]:border-b-0", cardRow)}>
        <StoreCell lang={lang} store={store} name={name} status={<NotReadyStatus lang={lang} />} />
        <td className={cx(cell, tableOnly)}>
          <NotReadyStatus lang={lang} />
        </td>
        <td className={cx(cell, "whitespace-normal", cardFull)} colSpan={STORE_TABLE_COLUMNS - 2}>
          <p className="max-w-3xl text-subdued">{statusExplanation(o.status, lang)}</p>
          <Link
            href={`/${lang}/connect?domain=${encodeURIComponent(store.domain)}`}
            className="mt-0.5 inline-block text-[13px] font-medium text-accent hover:underline"
          >
            {st.howToFix} →
          </Link>
        </td>
      </tr>
    );
  }

  const { status, kpis, range } = o;
  const currency = status.shop.currencyCode;
  const name = store.label ?? status.shop.name;
  const withDelta = range.compare !== "none";
  const money = (n: number) => formatMoney(n, currency, lang);
  const count = (n: number) => formatNumber(n, lang);
  const pct = (n: number) => formatPercent(n, lang, 2);

  let kpiCells: ReactNode;
  if (!kpis) {
    kpiCells = (
      <td className={cx(cell, "whitespace-normal", cardFull)} colSpan={KPI_KEYS.length}>
        <p className="relative z-[1] text-negative">
          {fmt(t.loadFailed, { message: errorMessage(o.error, lang) })}
        </p>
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
    kpiCells = (
      <>
        <td className={kpiCell}>
          <KpiLabel lang={lang} kpi="totalSales" />
          <KpiValue lang={lang} metric={kpis.totalSales} format={money} withDelta={withDelta} note={salesNote} />
        </td>
        <td className={kpiCell}>
          <KpiLabel lang={lang} kpi="orders" />
          <KpiValue
            lang={lang}
            metric={kpis.orders}
            format={count}
            withDelta={withDelta}
            note={ordersNote}
            suffix={atLeast ? "+" : undefined}
          />
        </td>
        <td className={kpiCell}>
          <KpiLabel lang={lang} kpi="aov" />
          <KpiValue lang={lang} metric={kpis.aov} format={money} withDelta={withDelta} note={salesNote} />
        </td>
        <td className={kpiCell}>
          <KpiLabel lang={lang} kpi="sessions" />
          <KpiValue lang={lang} metric={kpis.sessions} format={count} withDelta={withDelta} note={sessionsNote} />
        </td>
        <td className={kpiCell}>
          <KpiLabel lang={lang} kpi="conversion" />
          <KpiValue lang={lang} metric={kpis.conversion} format={pct} withDelta={withDelta} note={sessionsNote} />
        </td>
      </>
    );
  }

  return (
    <tr className={cx("group relative hover:bg-surface-hover [&:last-child>td]:border-b-0", cardRow)}>
      <StoreCell
        lang={lang}
        store={store}
        name={name}
        href={`/${lang}/s/${store.id}/orders`}
        missingScopes={status.missingScopes}
        shop={{ plan: status.shop.plan, currency }}
        status={<ReadyStatus lang={lang} />}
      />
      <td className={cx(cell, tableOnly)}>
        <ReadyStatus lang={lang} />
      </td>
      {kpiCells}
    </tr>
  );
}

/* ------------------------------------------------------------------ totals footer */

export async function StoreTotals({ lang, stores, rp }: { lang: Locale; stores: PublicStore[]; rp: HomeRangeParams }) {
  const t = storesMessages[lang];
  const overviews = await Promise.all(stores.map((s) => loadStoreOverview(s.id, rp.range, rp.from, rp.to, rp.compare)));
  const groups = totalsByCurrency(overviews);
  const zones = [...new Set(overviews.flatMap((o) => (o.ok ? [o.status.shop.ianaTimezone] : [])))];
  const withDelta = overviews.some((o) => o.ok && o.range.compare !== "none");
  if (!groups.length && zones.length < 2) return null;

  const total = (kpi: KpiKey, c: TotalCell, format: (n: number) => string) => (
    <td className={cx(kpiCell, "border-t border-line-strong bg-surface-muted font-semibold")}>
      <KpiLabel lang={lang} kpi={kpi} />
      <KpiValue lang={lang} metric={c.metric} format={format} withDelta={withDelta} partial={c.partial ? t.partialTotal : undefined} />
    </td>
  );

  return (
    <tfoot className="@max-5xl:block">
      {groups.map((g) => {
        const money = (n: number) => formatMoney(n, g.currency, lang);
        const count = (n: number) => formatNumber(n, lang);
        return (
          <tr key={g.currency} className={cx(cardGrid, "@max-5xl:border-t @max-5xl:border-line-strong @max-5xl:bg-surface-muted")}>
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
      {zones.length > 1 ? (
        // a block in the card layout, so the note wraps to the card's width instead of the table's
        <tr className="@max-5xl:block">
          <td colSpan={STORE_TABLE_COLUMNS} className="px-4 py-2 text-xs text-subdued @max-5xl:block">
            {fmt(t.tzNote, { zones: zones.join(", ") })}
          </td>
        </tr>
      ) : null}
    </tfoot>
  );
}
