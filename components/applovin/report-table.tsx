import "server-only";
import { Fragment } from "react";
import { TransitionLink } from "@/components/client/filters";
import { InfoTip } from "@/components/ui/info-tip";
import { IconArrowDown, IconArrowUp, IconChevronLeft, IconChevronRight } from "@/components/ui/icons";
import { cx, EmptyState } from "@/components/ui/primitives";
import { formatMetric, metricDefinition, type MetricKey } from "@/lib/applovin/columns";
import { appLovinSearch, DEFAULT_ROWS, nextSort, ROWS_OPTIONS, type AppLovinQuery, type DimKey } from "@/lib/applovin/params";
import { buildAppLovinTable, type AppLovinReport, type AppLovinTable, type AppLovinTableRow } from "@/lib/applovin/report";
import { formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { applovinMessages } from "@/lib/i18n/messages/applovin";
import { common } from "@/lib/i18n/messages/common";
import type { DataResult } from "@/lib/shopify/result";
import { AppLovinErrorBanner } from "./error-banner";
import { RowsPerPageSelect } from "./report-toolbar";

/**
 * The AppLovin report's table, like AppLovin's Reporting page: the grouped dimension columns first (the date first),
 * then the visible metrics in `?cols=` order, a shaded Total row under the rows, and a footer with "Rows per page"
 * and ‹ page ›.
 *
 * Server component: it awaits the page's one AppLovin read (`data`, shared with the header's "Updated …"), builds the
 * table with buildAppLovinTable (pure: grouping, the week / month roll-up, the code-side filters, ratios recomputed
 * from sums, sort, page — lib/applovin/report.ts), and formats every number here, on the server (Node's and the
 * browser's ICU can word "1.174,56 US$" differently: no hydration mismatch). A failure is AppLovinErrorBanner; no
 * row at all is the empty state; nothing grouped (`group=none`) is the Total alone, with a note.
 *
 * Column names stay AppLovin's English ones in both languages (user's decision 7); each metric header has its
 * definition behind an ⓘ (InfoTip: tap / click / keyboard, not hover-only). Headers sort (a link per column,
 * aria-sort on the sorted one; the arrow hangs in the cell's padding so sorting never widens a column): a click on
 * another column starts descending for metrics and the date, ascending for names (params.ts nextSort); again flips
 * it. Sorting and paging re-use the cached AppLovin rows — no new AppLovin call.
 *
 * Phones and tablets: the table scrolls sideways inside the card with its first column sticky (opaque, shaded, a
 * line on its right edge), so the row's date / campaign stays in view. `border-separate` because sticky cells of a
 * collapsed-border table leave their borders behind when they move.
 */
export async function ReportTable({
  data,
  query,
  lang,
  path,
  storeId,
  domain,
}: {
  data: Promise<DataResult<AppLovinReport>>;
  query: AppLovinQuery;
  lang: Locale;
  /** The page's path ("/vi/s/sol/applovin"): sort and page links. */
  path: string;
  storeId: string;
  /** The shop domain (the error banner's Connect link). */
  domain: string;
}) {
  const res = await data;
  if (!res.ok) return <AppLovinErrorBanner error={res.error} lang={lang} storeId={storeId} domain={domain} />;
  const t = applovinMessages[lang];
  const table = buildAppLovinTable(res.data, query, { lang });
  if (!table.total.apiRows) return <EmptyState title={t.noData} hint={t.noDataHint} />;

  const href = (overrides: Partial<AppLovinQuery>) => {
    const search = appLovinSearch(query, overrides);
    return search ? `${path}?${search}` : path;
  };
  const grouped = table.dimCols.length > 0;

  return (
    <div className="@container">
      <div className="relative overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-left text-[13px]">
          <caption className="sr-only">{fmt(t.tableCaption, { from: query.from, to: query.to })}</caption>
          <thead>
            <tr>
              {/* nothing grouped: a leading column holds the Total row's name */}
              {!grouped ? (
                <th scope="col" className={cx(TH, STICKY)}>
                  <span className="sr-only">{t.total}</span>
                </th>
              ) : null}
              {table.dimCols.map((c, i) => (
                <SortHeader key={c.key} table={table} colKey={c.key} label={c.label} align="left" sticky={i === 0} href={href} lang={lang} />
              ))}
              {table.metricCols.map((c) => (
                <SortHeader
                  key={c.key}
                  table={table}
                  colKey={c.key}
                  label={c.label}
                  align="right"
                  sticky={false}
                  href={href}
                  lang={lang}
                  definition={metricDefinition(c.key, lang)}
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((r) => (
              <tr key={r.key} className="hover:bg-surface-hover">
                {table.dimCols.map((c, i) => {
                  const cell = r.dims[c.key];
                  const label = cell?.label ?? "—";
                  // the first column names the row (a row header for screen readers); the others are plain cells
                  const Cell = i === 0 ? "th" : "td";
                  return (
                    <Cell
                      key={c.key}
                      scope={i === 0 ? "row" : undefined}
                      className={cx(TD, i === 0 ? cx(STICKY, "bg-surface-muted text-left font-medium text-ink") : "text-ink", isTimeDim(c.key) && "tnum")}
                    >
                      {isTimeDim(c.key) ? (
                        // never cut: a week / month ("2026-11-02 - 2026-11-08") wraps after its " - " on phones (never
                        // inside a date), so the sticky first column stays narrow and still shows both dates
                        <span className="block whitespace-normal @3xl:whitespace-nowrap">
                          {label.split(" - ").map((part, j, all) => (
                            <Fragment key={j}>
                              {j > 0 ? " " : null}
                              <span className="whitespace-nowrap">{j < all.length - 1 ? `${part} -` : part}</span>
                            </Fragment>
                          ))}
                        </span>
                      ) : (
                        // long campaign / creative-set names are cut (the whole name on hover); narrower on phones
                        <span className="block max-w-[11rem] truncate @3xl:max-w-[18rem]" title={label}>
                          {label}
                        </span>
                      )}
                    </Cell>
                  );
                })}
                <MetricCells row={r} table={table} lang={lang} />
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className={cx(TOTAL_TD, STICKY, "text-left")}>
                {t.total}
              </th>
              {table.dimCols.slice(1).map((c) => (
                <td key={c.key} className={TOTAL_TD} />
              ))}
              <MetricCells row={table.total} table={table} lang={lang} total />
            </tr>
          </tfoot>
        </table>
      </div>
      {grouped ? (
        <Footer table={table} query={query} lang={lang} href={href} />
      ) : (
        <p className="border-t border-line bg-surface-muted px-4 py-2.5 text-xs text-subdued">
          {t.totalOnly} {t.usd}
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ cells */

const TH = "h-9 border-b border-line bg-surface-muted px-3 text-xs font-medium whitespace-nowrap text-subdued first:pl-4 last:pr-4";
const TD = "h-10 border-b border-line px-3 py-1.5 whitespace-nowrap first:pl-4 last:pr-4";
const TOTAL_TD = "h-10 bg-surface-muted px-3 py-1.5 font-semibold whitespace-nowrap text-ink first:pl-4 last:pr-4";
/** The first column while the table scrolls sideways: opaque (its own background), above the cells passing under it. */
const STICKY = "sticky left-0 z-[1] shadow-[inset_-1px_0_0_var(--color-line)]";

const isTimeDim = (key: DimKey) => key === "date" || key === "hour";

function MetricCells({ row, table, lang, total = false }: { row: AppLovinTableRow; table: AppLovinTable; lang: Locale; total?: boolean }) {
  return table.metricCols.map((c) => {
    const v = row.metrics[c.key];
    return (
      <td key={c.key} className={cx(total ? TOTAL_TD : TD, "tnum text-right", v == null ? "text-faint" : !total && "text-ink")}>
        {formatMetric(c.kind, v, lang)}
      </td>
    );
  });
}

/* ------------------------------------------------------------------ headers */

function SortHeader({
  table,
  colKey,
  label,
  align,
  sticky,
  href,
  lang,
  definition,
}: {
  table: AppLovinTable;
  colKey: DimKey | MetricKey;
  label: string;
  align: "left" | "right";
  sticky: boolean;
  href: (overrides: Partial<AppLovinQuery>) => string;
  lang: Locale;
  /** A metric's definition (its ⓘ); dimensions have none. */
  definition?: string;
}) {
  const t = applovinMessages[lang];
  const active = table.sort?.key === colKey ? table.sort : null;
  const next = nextSort(table.sort, colKey);
  // "Sort by {column}" around the visible name, for screen readers (the link's name keeps its visible text)
  const [pre = "", post = ""] = t.sortBy.split("{column}");
  const arrow = active ? active.dir === "asc" ? <IconArrowUp size={12} /> : <IconArrowDown size={12} /> : null;
  return (
    <th
      scope="col"
      aria-sort={active ? (active.dir === "asc" ? "ascending" : "descending") : undefined}
      className={cx(TH, align === "right" && "text-right", sticky && STICKY)}
    >
      {/* wider gap on touch: the ⓘ's enlarged hit area would otherwise cover the end of the sort link */}
      <span className={cx("inline-flex items-center gap-0.5 pointer-coarse:gap-2.5", align === "right" && "justify-end")}>
        <TransitionLink
          // a re-sort of the same report isn't worth a Back step
          replace
          href={href({ sort: next.sort, dir: next.dir })}
          className={cx("relative inline-block rounded hover:text-ink focus-visible:outline-2 focus-visible:outline-accent", active && "text-ink")}
        >
          {pre ? <span className="sr-only">{pre}</span> : null}
          {label}
          {post ? <span className="sr-only">{post}</span> : null}
          {/* the arrow hangs in the cell's padding (left of a right-aligned name, right of a left-aligned one) */}
          {arrow ? <span className={cx("absolute top-0.5", align === "right" ? "right-full mr-0.5" : "left-full ml-px")}>{arrow}</span> : null}
        </TransitionLink>
        {definition ? (
          <InfoTip label={fmt(t.aboutColumn, { column: label })} align={align === "right" ? "end" : "start"}>
            {definition}
          </InfoTip>
        ) : null}
      </span>
    </th>
  );
}

/* ------------------------------------------------------------------ footer */

function Footer({
  table,
  query,
  lang,
  href,
}: {
  table: AppLovinTable;
  query: AppLovinQuery;
  lang: Locale;
  href: (overrides: Partial<AppLovinQuery>) => string;
}) {
  const t = applovinMessages[lang];
  const c = common[lang];
  const btn = "grid size-7 place-items-center rounded-lg bg-surface shadow-[var(--shadow-button)] hover:bg-surface-hover pointer-coarse:size-10";
  const off = "grid size-7 place-items-center rounded-lg text-faint pointer-coarse:size-10";
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line bg-surface-muted px-4 py-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <RowsPerPageSelect value={query.rows} options={ROWS_OPTIONS} defaultValue={DEFAULT_ROWS} label={t.rowsPerPage} />
        <span className="text-xs text-subdued tnum">
          {table.rowCount === 1 ? t.rowCountOne : fmt(t.rowCount, { count: formatNumber(table.rowCount, lang) })} · {t.usd}
        </span>
      </div>
      <nav aria-label={fmt(t.pageOf, { page: table.page, pages: table.pages })} className="flex items-center gap-2">
        {table.page > 1 ? (
          <TransitionLink href={href({ page: table.page - 1 })} className={btn}>
            <IconChevronLeft />
            <span className="sr-only">{c.previous}</span>
          </TransitionLink>
        ) : (
          <span className={off} aria-disabled>
            <IconChevronLeft />
            <span className="sr-only">{c.previous}</span>
          </span>
        )}
        <span className="text-xs text-subdued tnum">{fmt(t.pageOf, { page: formatNumber(table.page, lang), pages: formatNumber(table.pages, lang) })}</span>
        {table.page < table.pages ? (
          <TransitionLink href={href({ page: table.page + 1 })} className={btn}>
            <IconChevronRight />
            <span className="sr-only">{c.next}</span>
          </TransitionLink>
        ) : (
          <span className={off} aria-disabled>
            <IconChevronRight />
            <span className="sr-only">{c.next}</span>
          </span>
        )}
      </nav>
    </div>
  );
}
