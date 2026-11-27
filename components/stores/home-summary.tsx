import Link from "next/link";
import { Fragment, Suspense } from "react";
import { UpdatedAt } from "@/components/client/updated-at";
import { InfoTip } from "@/components/ui/info-tip";
import { cx, Skeleton } from "@/components/ui/primitives";
import { formatMoney, formatNumber, formatPercent } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { storesMessages } from "@/lib/i18n/messages/stores";
import {
  countTotals,
  DISPUTE_RATE_AMBER,
  disputeRateTone,
  loadStatus,
  loadStoreAttention,
  totalsByCurrency,
  type TotalCell,
} from "@/lib/shopify/overview";
import type { PublicStore } from "@/lib/stores/repository";
import {
  countText,
  disputesHref,
  firstCompareText,
  MetricDelta,
  overviewsWithin,
  PartialMark,
  partialNote,
  rateText,
  staleHref,
  storeRowId,
  type HomeRangeParams,
} from "./store-table";

/**
 * The KPI strip under the home page's date toolbar: the all-stores totals (sales and AOV per currency — never
 * converted —, orders, sessions and conversion over every store), "N of M stores ready" / "N stores not ready", and
 * the "Needs attention" totals (open disputes, late orders, stores with a dispute rate from DISPUTE_RATE_AMBER), each
 * opening the per-store breakdown. Its own Suspense in the page; the KPI tiles wait for the stores at most
 * TOTALS_WAIT_MS (see overviewsWithin; late stores get the "*" note). Readiness and the attention totals count EVERY
 * store, each in its own Suspense, so they never hold the tiles back and never leave a late store out.
 */

const chip = "inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs leading-4 font-medium whitespace-nowrap";
const chipTone = {
  critical: "bg-badge-critical text-badge-critical-ink",
  warning: "bg-badge-warning text-badge-warning-ink",
  success: "bg-badge-success text-badge-success-ink",
} as const;

type Line = { key: string; cell: TotalCell; format: (n: number) => string };

/** One KPI tile: its name, then one line per currency (one line for counts), each with its delta and "*". */
function Tile({ lang, label, lines, late, compare, withDelta, className }: {
  lang: Locale;
  label: string;
  lines: Line[];
  late: number;
  compare?: string;
  withDelta: boolean;
  className?: string;
}) {
  const shown = lines.filter((l) => l.cell.metric?.value != null);
  return (
    <div className={cx("flex min-w-0 flex-col gap-1 bg-surface px-4 py-3", className)}>
      <p className="text-xs text-subdued">{label}</p>
      {shown.length ? (
        shown.map(({ key, cell, format }) => {
          const m = cell.metric!;
          const note = partialNote(lang, cell, late);
          return (
            <div key={key} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className={cx("font-semibold text-ink tnum", shown.length > 1 ? "text-base leading-6" : "text-lg leading-7")}>
                {format(m.value!)}
                {note ? <PartialMark lang={lang} note={note} /> : null}
              </span>
              {withDelta ? <MetricDelta lang={lang} metric={m} format={format} compare={compare} /> : null}
            </div>
          );
        })
      ) : (
        <span className="text-lg leading-7 font-semibold text-faint">—</span>
      )}
    </div>
  );
}

export async function HomeSummary({ lang, stores, rp }: { lang: Locale; stores: PublicStore[]; rp: HomeRangeParams }) {
  const t = storesMessages[lang];
  const { overviews, late } = await overviewsWithin(stores, rp);
  const money = totalsByCurrency(overviews, 1);
  const counts = countTotals(overviews);
  const withDelta = overviews.some((o) => o.ok && o.range.compare !== "none");
  const compare = firstCompareText(lang, overviews);
  const count = (n: number) => formatNumber(n, lang);
  const moneyLines = (pick: "totalSales" | "aov"): Line[] =>
    money.map((g) => ({ key: g.currency, cell: g[pick], format: (n: number) => formatMoney(n, g.currency, lang) }));
  const tile = { lang, late, compare, withDelta };

  return (
    <section aria-labelledby="home-summary-title" className="overflow-hidden rounded-[var(--radius-card)] bg-surface shadow-[var(--shadow-card)]">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
        <h2 id="home-summary-title" className="text-[13px] leading-5 font-semibold text-ink">
          {t.summaryTitle}
        </h2>
        <Suspense fallback={<Skeleton className="h-2.5 w-24" />}>
          <ReadyCount lang={lang} stores={stores} />
        </Suspense>
        <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
          <Suspense fallback={null}>
            <NotReadyChip lang={lang} stores={stores} />
          </Suspense>
          <Suspense fallback={null}>
            <AttentionTotals lang={lang} stores={stores} />
          </Suspense>
        </div>
      </header>
      {/* 5 tiles: 2 + 2 + 1 (full) on phones, 3 + 2 (the last spans two) on tablets, one row from lg */}
      <div className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-3 lg:grid-cols-5">
        <Tile {...tile} label={t.colTotalSales} lines={moneyLines("totalSales")} />
        <Tile {...tile} label={t.colOrders} lines={[{ key: "all", cell: counts.orders, format: count }]} />
        <Tile {...tile} label={t.colAov} lines={moneyLines("aov")} />
        <Tile {...tile} label={t.colSessions} lines={[{ key: "all", cell: counts.sessions, format: count }]} />
        <Tile
          {...tile}
          label={t.colConversion}
          lines={[{ key: "all", cell: counts.conversion, format: (n) => formatPercent(n, lang, 2) }]}
          className="max-sm:col-span-2 sm:max-lg:col-span-2"
        />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ readiness, all stores */

/**
 * Every store's status, from the React.cache'd probe the rows and overviews share (no extra request). Not bounded by
 * TOTALS_WAIT_MS: a store whose KPIs are late is still ready or not and must count as such (its status is the first
 * thing its overview awaits, so this settles before the slow part). Undefined for a probe that threw.
 */
function allStatuses(stores: PublicStore[]) {
  return Promise.all(stores.map((s) => loadStatus(s.id).catch(() => undefined)));
}

/** "22 of 24 stores ready" (its own Suspense in the strip's header). */
async function ReadyCount({ lang, stores }: { lang: Locale; stores: PublicStore[] }) {
  const statuses = await allStatuses(stores);
  const ready = statuses.filter((s) => s?.ok).length;
  return <span className="text-xs text-subdued">{fmt(storesMessages[lang].summaryReady, { ready, count: stores.length })}</span>;
}

/** "2 stores not ready": jumps to the first not-ready row (its explanation and the way to fix it are there). */
async function NotReadyChip({ lang, stores }: { lang: Locale; stores: PublicStore[] }) {
  const t = storesMessages[lang];
  const statuses = await allStatuses(stores);
  const notReady = stores.filter((_, i) => statuses[i]?.ok === false);
  if (!notReady.length) return null;
  return (
    <a
      href={`#${storeRowId(notReady[0].id)}`}
      className={cx(chip, chipTone.critical, "hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent")}
    >
      {notReady.length === 1 ? t.notReadyOne : fmt(t.notReadyMany, { count: notReady.length })}
    </a>
  );
}

/**
 * " · Cập nhật 3 phút trước" after the page subtitle's store count: the OLDEST cache fill among the KPIs of the stores
 * that answered within TOTALS_WAIT_MS, so it never claims more freshness than the stalest figure on screen (Refresh
 * brings it back to "vừa xong"). The absolute time is in UTC: the stores' own zones differ. Nothing until a store has
 * figures. Render it in <Suspense fallback={null}>.
 */
export async function HomeUpdatedAt({ lang, stores, rp }: { lang: Locale; stores: PublicStore[]; rp: HomeRangeParams }) {
  const { overviews } = await overviewsWithin(stores, rp);
  const times = overviews
    .map((o) => (o.ok && o.kpis?.fetchedAt ? Date.parse(o.kpis.fetchedAt) : NaN))
    .filter((ms) => Number.isFinite(ms));
  if (!times.length) return null;
  return (
    <>
      <span aria-hidden>·</span>
      <UpdatedAt at={Math.min(...times)} lang={lang} timeZone="UTC" />
    </>
  );
}

export function HomeSummarySkeleton() {
  return (
    <div aria-busy="true" className="overflow-hidden rounded-[var(--radius-card)] bg-surface shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-3 px-4 py-3">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-2.5 w-24" />
      </div>
      <div className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className={cx("flex flex-col gap-2 bg-surface px-4 py-3", i === 4 && "max-sm:col-span-2 sm:max-lg:col-span-2")}>
            <Skeleton className="h-2.5 w-20" />
            <Skeleton className="h-5 w-28" />
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ needs attention, all stores */

/**
 * "14 disputes", "10 late orders", "2 stores with a dispute rate from 0.5 %": the sums of the rows' chips. Each opens
 * the per-store breakdown, with a link to that store's filtered orders. Its own Suspense (the KPI tiles never wait for
 * it), so it waits for EVERY store — the React.cache'd counts the rows' chips stream from, no extra request — and a
 * slow store is never left out. A store whose counts failed turns the totals into "at least" ("+") and is named in
 * each breakdown; "Nothing to handle" only when every ready store answered (a failed count must not read as zero).
 */
async function AttentionTotals({ lang, stores }: { lang: Locale; stores: PublicStore[] }) {
  const t = storesMessages[lang];
  // undefined = the load threw; null = a store that isn't ready (the "not ready" chip counts it)
  const answered = await Promise.all(stores.map((s) => loadStoreAttention(s.id).catch(() => undefined)));
  const named = await Promise.all(
    stores.map(async (store, i) => {
      // already settled: the attention load awaited it
      const status = answered[i] === null ? undefined : await loadStatus(store.id).catch(() => undefined);
      return { store, name: store.label ?? (status?.ok ? status.shop.name : store.domain), res: answered[i] };
    }),
  );
  const ok = named.flatMap(({ store, name, res }) => (res?.ok ? [{ store, name, a: res.data }] : []));
  const unchecked = named.filter(({ res }) => res === undefined || (res !== null && !res.ok)).map((n) => n.name);
  const disputes = ok.filter((r) => r.a.openDisputes > 0).sort((a, b) => b.a.openDisputes - a.a.openDisputes);
  const stale = ok.filter((r) => r.a.stale > 0).sort((a, b) => b.a.stale - a.a.stale);
  const high = ok.filter((r) => disputeRateTone(r.a.disputeRate)).sort((a, b) => (b.a.disputeRate ?? 0) - (a.a.disputeRate ?? 0));
  const atLeast = unchecked.length > 0 || ok.some((r) => r.a.atLeast);

  if (!disputes.length && !stale.length && !high.length) {
    return ok.length && !unchecked.length ? <span className={cx(chip, chipTone.success)}>{t.nothingToHandle}</span> : null;
  }
  const sum = (list: typeof ok, pick: (r: (typeof ok)[number]) => number) => list.reduce((s, r) => s + pick(r), 0);
  const totalDisputes = sum(disputes, (r) => r.a.openDisputes);
  const totalStale = sum(stale, (r) => r.a.stale);
  const amber = formatPercent(DISPUTE_RATE_AMBER, lang, 1);
  const link = "font-medium text-accent hover:underline";
  // closes each breakdown: the stores whose counts failed (their rows say "Disputes not checked")
  const uncheckedLine = unchecked.length ? (
    <>
      <br />
      <span className="text-subdued">{fmt(t.attentionUnchecked, { stores: unchecked.join(", ") })}</span>
    </>
  ) : null;

  return (
    <>
      {disputes.length ? (
        <InfoTip
          label={t.disputesTotalHint}
          align="end"
          trigger={
            <span className={cx(chip, chipTone.critical)}>
              {totalDisputes === 1 && !atLeast ? t.disputesOne : fmt(t.disputesMany, { count: countText(lang, totalDisputes, atLeast) })}
            </span>
          }
        >
          {t.disputesTotalHint}
          {disputes.map((r) => (
            <Fragment key={r.store.id}>
              <br />
              <Link href={disputesHref(lang, r.store.id)} className={link}>
                {r.name}
              </Link>
              : {countText(lang, r.a.openDisputes, r.a.atLeast)}
            </Fragment>
          ))}
          {uncheckedLine}
        </InfoTip>
      ) : null}
      {stale.length ? (
        <InfoTip
          label={t.staleTotalHint}
          align="end"
          trigger={
            <span className={cx(chip, chipTone.warning)}>
              {totalStale === 1 && !atLeast ? t.staleOne : fmt(t.staleMany, { count: countText(lang, totalStale, atLeast) })}
            </span>
          }
        >
          {t.staleTotalHint}
          {stale.map((r) => (
            <Fragment key={r.store.id}>
              <br />
              <Link href={staleHref(lang, r.store.id, r.a)} className={link}>
                {r.name}
              </Link>
              : {countText(lang, r.a.stale, r.a.atLeast)}
            </Fragment>
          ))}
          {uncheckedLine}
        </InfoTip>
      ) : null}
      {high.length ? (
        <InfoTip
          label={fmt(t.highRateHint, { amber })}
          align="end"
          trigger={
            // red as soon as one store is from DISPUTE_RATE_RED, amber otherwise (the rows' and Analytics' colours)
            <span className={cx(chip, high.some((r) => disputeRateTone(r.a.disputeRate) === "critical") ? chipTone.critical : chipTone.warning)}>
              {high.length === 1 && !unchecked.length
                ? fmt(t.highRateOne, { amber })
                : fmt(t.highRateMany, { count: countText(lang, high.length, unchecked.length > 0), amber })}
            </span>
          }
        >
          {fmt(t.highRateHint, { amber })}
          {high.map((r) => (
            <Fragment key={r.store.id}>
              <br />
              <span className="font-medium">{r.name}</span>:{" "}
              {fmt(t.highRateLine, {
                rate: rateText(lang, r.a.disputeRate ?? 0),
                disputed: formatNumber(r.a.disputed, lang),
                orders: formatNumber(r.a.recentOrders, lang),
                days: r.a.rateDays,
              })}
            </Fragment>
          ))}
          {uncheckedLine}
        </InfoTip>
      ) : null}
    </>
  );
}
