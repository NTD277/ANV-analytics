"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Popover, radioGroupKeys } from "@/components/client/filters";
import { useUrlState } from "@/components/client/url-state";
import { InfoTip } from "@/components/ui/info-tip";
import { IconCheck, IconChevronDown, IconRefresh } from "@/components/ui/icons";
import { buttonClass, cx } from "@/components/ui/primitives";
import { fmt } from "@/lib/i18n/config";

/**
 * The AppLovin report's results toolbar, right-aligned like AppLovin's: "Attribution reporting: [Clicks and views ▾]",
 * "Columns" (the chooser), the "Cohort | Real time" switch and the export icon — plus the footer's "Rows per page"
 * select (RowsPerPageSelect). Client islands bound to the URL (lib/applovin/params.ts keys); every label comes from
 * the server (no i18n runtime here), every value from the server-parsed query.
 *
 * These apply at once (user's decision 6, 2026-11-30), unlike Customize filters' draft-until-Run:
 *  - attribution (`attr=click`) and mode (`mode=cohort`): a new AppLovin read — a history entry, back to page 1;
 *  - columns (`cols=`): the rows are cached with every metric (lib/applovin/report.ts), so toggling a column never
 *    calls AppLovin; it replaces the history entry and keeps the page;
 *  - rows per page (`rows=`): replaces the entry, back to page 1.
 * Defaults are written as no param, so a default report keeps the short URL Share copies. While a change loads,
 * the controls show the in-flight URL (`pendingSearch`), so quick clicks build on each other instead of undoing one.
 *
 * Export (decision 5): GET <exportHref>?<this page's query> → the WHOLE filtered table as CSV (every page, visible
 * columns, English headers: ./export/route.ts) from the same cached AppLovin rows. Fetched here rather than followed
 * as a link so a failure is a line next to the button instead of a page of plain text; an expired session reloads
 * the page (→ the login page, then back here).
 */

export type ReportToolbarLabels = {
  attribution: string;
  attr_click_and_view: string;
  attr_click: string;
  attributionHint: string;
  columns: string;
  columnsHint: string;
  columnsReset: string;
  unavailableNote: string;
  cohort: string;
  realtime: string;
  cohortHint: string;
  realtimeHint: string;
  reportMode: string;
  export: string;
  exportHint: string;
  exporting: string;
  /** "The export failed: {message}" */
  exportFailed: string;
};

/** One section of the Columns chooser (AppLovin's metric groups; metric names are AppLovin's English ones). */
export type ColumnGroup = { key: string; label: string; metrics: { key: string; label: string }[] };

type Attribution = "click_and_view" | "click";
type Mode = "realtime" | "cohort";

/**
 * The URL changes of this toolbar, applied to the URL being navigated to (an in-flight change is kept): `null`
 * removes a key (its default), `resetPage` drops the page number. Commas stay literal, as lib/applovin/params.ts
 * writes them ("cols=impressions,spend"), so the address bar — and the link Share copies — stays readable.
 */
function useApply() {
  const { navigate, currentUrl } = useUrlState();
  return (updates: Record<string, string | null>, { resetPage = true, replace = false }: { resetPage?: boolean; replace?: boolean } = {}) => {
    const url = currentUrl();
    for (const [key, value] of Object.entries(updates)) {
      url.searchParams.delete(key);
      if (value) url.searchParams.set(key, value);
    }
    if (resetPage) url.searchParams.delete("p");
    navigate(url.pathname + url.search.replace(/%2C/gi, ","), { replace });
  };
}

export function ReportToolbar({
  attribution,
  mode,
  cols,
  defaultCols,
  columnGroups,
  exportHref,
  labels,
}: {
  attribution: Attribution;
  mode: Mode;
  /** The visible metric columns (the committed `?cols=`, defaults resolved). */
  cols: string[];
  defaultCols: string[];
  columnGroups: ColumnGroup[];
  /** The export route's path (no query: the page's own is added at click time). */
  exportHref: string;
  labels: ReportToolbarLabels;
}) {
  const { pendingSearch } = useUrlState();
  const apply = useApply();

  // what the user is looking at: the in-flight URL while a change loads, else the server's values
  const attr: Attribution = pendingSearch ? (pendingSearch.get("attr") === "click" ? "click" : "click_and_view") : attribution;
  const shownMode: Mode = pendingSearch ? (pendingSearch.get("mode") === "cohort" ? "cohort" : "realtime") : mode;
  const catalog = columnGroups.flatMap((g) => g.metrics.map((m) => m.key));
  const shownCols = pendingSearch ? colsOf(pendingSearch.get("cols"), catalog, defaultCols) : cols;

  return (
    <div className="@container border-b border-line">
      <div className="flex flex-wrap items-center justify-end gap-2 px-3 py-2">
        <AttributionMenu value={attr} labels={labels} onPick={(v) => apply({ attr: v === "click" ? "click" : null })} />
        <ColumnsMenu
          shown={shownCols}
          catalog={catalog}
          defaultCols={defaultCols}
          groups={columnGroups}
          labels={labels}
          onChange={(next) => apply({ cols: sameList(next, defaultCols) ? null : next.join(",") }, { resetPage: false, replace: true })}
        />
        <ModeSwitch value={shownMode} labels={labels} onPick={(v) => apply({ mode: v === "cohort" ? "cohort" : null })} />
        <ExportButton href={exportHref} labels={labels} />
      </div>
    </div>
  );
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** `?cols=` as the page parses it: known keys, in order, without repeats; none → the defaults. */
function colsOf(raw: string | null, catalog: string[], defaults: string[]): string[] {
  const out: string[] = [];
  for (const k of (raw ?? "").split(",")) if (catalog.includes(k) && !out.includes(k)) out.push(k);
  return out.length ? out : defaults;
}

/* ------------------------------------------------------------------ attribution */

const pillClass =
  "inline-flex h-8 items-center gap-1 rounded-lg bg-surface px-2.5 text-xs font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:h-10";

function AttributionMenu({ value, labels, onPick }: { value: Attribution; labels: ReportToolbarLabels; onPick: (v: Attribution) => void }) {
  const options: { value: Attribution; label: string }[] = [
    { value: "click_and_view", label: labels.attr_click_and_view },
    { value: "click", label: labels.attr_click },
  ];
  const current = options.find((o) => o.value === value) ?? options[0];
  return (
    <Popover
      align="end"
      width={300}
      trigger={({ open, toggle, id }) => (
        <button type="button" onClick={toggle} aria-expanded={open} aria-controls={id} className={pillClass}>
          {/* the name stays in the button (visible from @md, read out always) */}
          <span className="text-subdued @max-md:sr-only">{labels.attribution}:</span>
          {current.label}
          <IconChevronDown size={14} />
        </button>
      )}
    >
      {(close) => (
        <div className="flex flex-col">
          <div className="flex flex-col" role="radiogroup" aria-label={labels.attribution} onKeyDown={radioGroupKeys}>
            <p aria-hidden className="px-2 pt-1 pb-1.5 text-xs font-medium text-subdued">
              {labels.attribution}
            </p>
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={o.value === value}
                onClick={() => {
                  if (o.value !== value) onPick(o.value);
                  close();
                }}
                className={cx(
                  "flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover pointer-coarse:min-h-11",
                  o.value === value && "font-semibold",
                )}
              >
                {o.label}
                {o.value === value ? <IconCheck size={14} /> : null}
              </button>
            ))}
          </div>
          <p className="mt-1 border-t border-line px-2 pt-2 pb-1 text-xs text-subdued">{labels.attributionHint}</p>
        </div>
      )}
    </Popover>
  );
}

/* ------------------------------------------------------------------ columns */

function ColumnsMenu({
  shown,
  catalog,
  defaultCols,
  groups,
  labels,
  onChange,
}: {
  shown: string[];
  catalog: string[];
  defaultCols: string[];
  groups: ColumnGroup[];
  labels: ReportToolbarLabels;
  onChange: (next: string[]) => void;
}) {
  const ids = useId();
  // a ticked column takes its place in AppLovin's catalog order (the defaults are in that order too); the last
  // visible column can't be unticked — a report always shows at least one metric
  function toggle(key: string) {
    const on = shown.includes(key);
    if (on && shown.length === 1) return;
    const set = on ? shown.filter((k) => k !== key) : [...shown, key];
    onChange(catalog.filter((k) => set.includes(k)));
  }
  const isDefault = sameList(shown, defaultCols);
  return (
    <Popover
      align="end"
      width={340}
      label={labels.columns}
      trigger={({ open, toggle: t, id }) => (
        <button type="button" onClick={t} aria-expanded={open} aria-controls={id} className={pillClass}>
          <IconColumns />
          {labels.columns}
          <span className="text-subdued tnum">({shown.length})</span>
          <IconChevronDown size={14} />
        </button>
      )}
    >
      {() => (
        <div className="flex flex-col gap-2 p-1">
          <div className="flex items-center justify-between gap-2 px-1">
            <p className="text-xs text-subdued">{labels.columnsHint}</p>
            {/* always rendered (aria-disabled on the defaults): a button that disappears while it has the focus drops
                the focus to <body> */}
            <button
              type="button"
              onClick={() => !isDefault && onChange(defaultCols)}
              aria-disabled={isDefault || undefined}
              className="shrink-0 rounded text-xs font-medium text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent aria-disabled:cursor-default aria-disabled:text-faint aria-disabled:no-underline"
            >
              {labels.columnsReset}
            </button>
          </div>
          {groups.map((g) => (
            <fieldset key={g.key} className="flex flex-col">
              <legend className="px-1 pb-1 text-xs font-semibold text-ink">{g.label}</legend>
              <div className="grid grid-cols-2 gap-x-2">
                {g.metrics.map((m) => {
                  const id = `${ids}-${m.key}`;
                  const on = shown.includes(m.key);
                  return (
                    <label
                      key={m.key}
                      htmlFor={id}
                      className="flex min-w-0 cursor-pointer items-center gap-2 rounded-lg px-1 py-1 text-[13px] hover:bg-surface-hover pointer-coarse:min-h-11"
                    >
                      <input
                        id={id}
                        type="checkbox"
                        checked={on}
                        // the last visible column stays: a report shows at least one metric
                        disabled={on && shown.length === 1}
                        onChange={() => toggle(m.key)}
                        className="size-4 shrink-0 accent-primary"
                      />
                      <span className="truncate">{m.label}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}
          <p className="border-t border-line px-1 pt-2 text-xs text-subdued">{labels.unavailableNote}</p>
        </div>
      )}
    </Popover>
  );
}

/* ------------------------------------------------------------------ Cohort | Real time */

function ModeSwitch({ value, labels, onPick }: { value: Mode; labels: ReportToolbarLabels; onPick: (v: Mode) => void }) {
  const options: { value: Mode; label: string; hint: string }[] = [
    { value: "cohort", label: labels.cohort, hint: labels.cohortHint },
    { value: "realtime", label: labels.realtime, hint: labels.realtimeHint },
  ];
  return (
    <div className="flex items-center gap-0.5">
      <div role="radiogroup" aria-label={labels.reportMode} onKeyDown={radioGroupKeys} className="inline-flex h-8 items-center gap-0.5 rounded-lg bg-surface-selected p-0.5 pointer-coarse:h-10">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              // roving tab stop: Tab enters the group on the checked option, arrows move inside (radioGroupKeys)
              tabIndex={on ? 0 : -1}
              title={o.hint}
              onClick={() => !on && onPick(o.value)}
              className={cx(
                "h-full rounded-md px-2.5 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-accent",
                on ? "bg-surface text-ink shadow-[var(--shadow-button)]" : "text-subdued hover:text-ink",
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      {/* the hints for touch and keyboard users (title= only shows on mouse hover) */}
      <InfoTip label={labels.reportMode} align="end">
        <strong>{labels.cohort}:</strong> {labels.cohortHint}
        <br />
        <strong>{labels.realtime}:</strong> {labels.realtimeHint}
      </InfoTip>
    </div>
  );
}

/* ------------------------------------------------------------------ export */

function ExportButton({ href, labels }: { href: string; labels: ReportToolbarLabels }) {
  const { currentUrl } = useUrlState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  async function run() {
    if (busy) return;
    const ac = new AbortController();
    abort.current = ac;
    setBusy(true);
    setError(null);
    try {
      // the report on screen, or the one loading (a change made a moment ago)
      const res = await fetch(`${href}${currentUrl().search}`, { cache: "no-store", signal: ac.signal });
      // an expired session: proxy.ts redirects to the login page (fetch follows it) or the route answers 401
      if (res.status === 401 || res.redirected) {
        window.location.reload();
        return;
      }
      const type = res.headers.get("content-type") ?? "";
      if (!res.ok || !type.includes("text/csv")) {
        // the route answers its failures in one plain-text line (AppLovin's message, the key already masked)
        const text = type.includes("text/plain") ? (await res.text().catch(() => "")).trim().slice(0, 300) : "";
        throw new Error(text || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "applovin_report.csv";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) {
      if (!ac.signal.aborted) setError(fmt(labels.exportFailed, { message: (e as Error)?.message || String(e) }));
    } finally {
      if (abort.current === ac) abort.current = null;
      if (!ac.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      {error ? (
        <span role="alert" className="max-w-72 text-xs text-negative">
          {error}
        </span>
      ) : null}
      <button
        type="button"
        onClick={run}
        disabled={busy}
        title={labels.exportHint}
        aria-label={busy ? labels.exporting : labels.export}
        // px-0! — buttonClass's px-3 would otherwise win and squeeze the icon into 8px
        className={cx(buttonClass("secondary"), "w-8 px-0! pointer-coarse:size-10")}
      >
        {busy ? <IconRefresh size={16} className="shrink-0 animate-spin" /> : <IconDownload />}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ rows per page (the table's footer) */

/**
 * "Rows per page [50 ▾]" — a native select (touch-friendly: 16px on coarse pointers, app/globals.css) bound to
 * `?rows=`; the default (50) is written as no param, and a new page size starts on page 1. Like the toolbar's other
 * controls it shows the in-flight value while the new page loads, then the server's (back / forward, a saved report)
 * — no local state and no remount, so the select keeps the keyboard focus.
 */
export function RowsPerPageSelect({ value, options, defaultValue, label }: { value: number; options: readonly number[]; defaultValue: number; label: string }) {
  const apply = useApply();
  const { pendingSearch } = useUrlState();
  const pending = Number(pendingSearch?.get("rows") ?? defaultValue);
  const current = String(pendingSearch ? (options.includes(pending) ? pending : defaultValue) : value);
  const id = useId();
  return (
    <span className="inline-flex items-center gap-2">
      <label htmlFor={id} className="text-xs text-subdued">
        {label}
      </label>
      <span className="relative inline-flex h-7 items-center rounded-lg bg-surface text-xs font-medium shadow-[var(--shadow-button)] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent hover:bg-surface-hover pointer-coarse:h-10">
        <select
          id={id}
          value={current}
          onChange={(e) => {
            const next = e.target.value;
            // replace: another page size of the same report isn't worth a Back step
            apply({ rows: Number(next) === defaultValue ? null : next }, { replace: true });
          }}
          className="h-full cursor-pointer appearance-none rounded-lg bg-transparent pr-7 pl-2.5 tnum outline-none"
        >
          {options.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <IconChevronDown size={14} className="pointer-events-none absolute right-2" />
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ icons (the app's set has neither) */

function IconColumns() {
  return (
    <svg width={14} height={14} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="3.5" width="14" height="13" rx="2" />
      <path d="M7.7 3.5v13M12.3 3.5v13" />
    </svg>
  );
}

function IconDownload() {
  return (
    <svg width={16} height={16} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden>
      <path d="M10 3.5v9M6.5 9 10 12.5 13.5 9M4 14.5v1A1.5 1.5 0 0 0 5.5 17h9a1.5 1.5 0 0 0 1.5-1.5v-1" />
    </svg>
  );
}
