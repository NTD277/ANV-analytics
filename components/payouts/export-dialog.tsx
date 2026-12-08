"use client";

import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { CalendarRange, type CalendarRangeValue } from "@/components/client/calendar-range";
import { useSelection, useSelectionAction, type SelectionSnapshot } from "@/components/client/selection";
import { useUrlState } from "@/components/client/url-state";
import { IconX } from "@/components/ui/icons";
import { Banner, Button } from "@/components/ui/primitives";
import { MAX_SELECTED_IDS } from "@/lib/export-limits";
import { fmt } from "@/lib/i18n/config";

/**
 * "Export" button + Shopify-style "Export items" modal (native <dialog>: focus trap, Esc, backdrop click).
 * Downloads the CSV from the export Route Handler with fetch() so it can show progress (rows received)
 * and errors, then saves it with a temporary object URL.
 * The scope picker and the modal shell are shared with "Export to Sheets" (sheet-export-dialog.tsx).
 * On a page with row checkboxes (components/client/selection.tsx) the dialog also offers "Selected: N" — and opens on
 * it while 1…MAX_SELECTED_IDS rows are ticked (above that it is disabled, with the limit) — and is a button of the
 * selection bar.
 */

export type ExportLabels = Record<
  | "exportButton"
  | "exportTitle"
  | "close"
  | "exportSection"
  | "scopeCurrent"
  | "scopeAll"
  | "scopeSelected"
  | "scopeSelectedOne"
  | "scopeSelectedMax"
  | "scopeSearch"
  | "scopeSearchMore"
  | "scopeSearchNone"
  | "scopeDates"
  | "exportAs"
  | "formatExcel"
  | "formatPlain"
  | "cancel"
  | "exportItems"
  | "exportPreparing"
  | "exportProgress"
  | "exportDone"
  | "exportFailed"
  | "exportUnauthorized"
  | "exportBadRequest"
  | "pickRange"
  | "prevMonth"
  | "nextMonth"
  | "startDate"
  | "endDate",
  string
>;

/** "selected" = the rows ticked on the list, on one or more of its pages (sent as `ids`). */
export type ExportScope = "current" | "all" | "search" | "dates" | "selected";

/**
 * An error the dialogs raise themselves, already worded for the user. Anything else (a dropped connection,
 * "network error", "Load failed" …) is shown as the dialog's own localized failure message.
 */
export class DialogError extends Error {}
type Format = "excel" | "plain";
type Status = { kind: "idle" } | { kind: "running"; rows: number } | { kind: "done"; rows: number } | { kind: "error"; message: string };

/** What every export dialog needs to offer the scopes. */
export type ScopeContext = {
  /** Items matching the page's filters, null when unknown ("N+ items matching your search"). */
  currentCount: number | null;
  hasMore: boolean;
  filtersActive: boolean;
  /** Today in the shop timezone (calendar max). */
  today: string;
  /** BCP-47 locale for numbers and calendar names. */
  locale: string;
  /** Month filter of the page ("YYYY-MM"): the dialogs then open on "items matching your search". */
  month: string | null;
};

/** Filter / sort params copied from the Order transactions page URL into the export request (default). */
export const TXN_FILTER_KEYS: readonly string[] = ["type", "payout_status", "range", "from", "to", "dir"];

/**
 * Export request params: the page's filters and sort (+ its cursor for "current"), the scope and the date span.
 * `pageSearch` is the page URL's query AS IT WAS WHEN THE DIALOG OPENED (useOpenSnapshot), so a navigation
 * committing while the dialog is open can't make the rows disagree with what the dialog was set up for.
 */
export function exportParams(
  scope: ExportScope,
  range: CalendarRangeValue,
  pageSearch: string,
  filterKeys: readonly string[] = TXN_FILTER_KEYS,
  /** The ticked rows ("selected" scope). */
  ids: readonly string[] = [],
): URLSearchParams {
  const page = new URLSearchParams(pageSearch);
  const params = new URLSearchParams();
  for (const k of filterKeys) page.getAll(k).forEach((v) => params.append(k, v));
  if (scope === "current") {
    // the page: its cursor, or its number (`p`) where the list pages by number (the orders' due sort)
    for (const k of ["after", "before", "p"]) {
      const v = page.get(k);
      if (v) params.set(k, v);
    }
  }
  params.set("scope", scope);
  if (scope === "dates" && range.from) {
    params.set("efrom", range.from);
    params.set("eto", range.to ?? range.from);
  }
  if (scope === "selected") params.set("ids", ids.join(","));
  return params;
}

/**
 * Scope + date span state of one dialog. `selectable`: the page has row checkboxes, so the dialog offers
 * "Selected: N" (N = the rows ticked when it opened, on every page of the list; unavailable with none or more than
 * MAX_SELECTED_IDS).
 */
export function useExportScope(filtersActive: boolean, month: string | null, selectable = false) {
  const [scope, setScopeState] = useState<ExportScope>(month ? "search" : "current");
  const [range, setRange] = useState<CalendarRangeValue>({ from: null, to: null });
  const [selected, setSelected] = useState<readonly string[]>([]);
  // The scope was chosen for the user (a Month filter → "search"; ticked rows → "selected"; "Select all N" →
  // "search" / "all"), not by them: undo it once that reason is gone.
  const auto = useRef(Boolean(month));
  return {
    scope,
    /** A scope the user picked. */
    setScope: (s: ExportScope) => {
      auto.current = false;
      setScopeState(s);
    },
    range,
    setRange,
    selectable,
    /** The rows ticked when the dialog opened (the "selected" scope's `ids`). */
    selected,
    /**
     * Call when the dialog opens, with the page's selection then: ticked rows → "Selected: N"; every row the filters
     * match ("Select all N") → "items matching your search", or "All items" without filters; else, with a Month filter,
     * "items matching your search" (= that month). Without filters that option is unavailable.
     */
    resetForOpen: (picked: SelectionSnapshot | null = null) => {
      setSelected(picked?.ids ?? []);
      if (picked?.allMatching) {
        auto.current = true;
        setScopeState(filtersActive ? "search" : "all");
      } else if (picked?.ids.length && picked.ids.length <= MAX_SELECTED_IDS) {
        auto.current = true;
        setScopeState("selected");
      } else if (month) {
        auto.current = true;
        setScopeState("search");
      } else if (auto.current || scope === "selected" || (scope === "search" && !filtersActive)) {
        auto.current = false;
        setScopeState("current");
      }
    },
    missingDates: scope === "dates" && !range.from,
    /** "Selected: N" can be exported (something is ticked, and not too much). */
    selectedOk: selected.length > 0 && selected.length <= MAX_SELECTED_IDS,
  };
}

/**
 * The page URL's query captured when a dialog opens, and whether a filter change is still loading
 * (the export buttons wait for it: the dialog is set up from the committed page).
 */
export function useOpenSnapshot() {
  const { isPending } = useUrlState();
  const snapshot = useRef("");
  return {
    isPending,
    take: () => {
      snapshot.current = window.location.search;
    },
    get: () => snapshot.current,
  };
}

/**
 * "Export" radio group: Current page / All items / Selected: N (pages with row checkboxes) / N+ matching your search /
 * Items by date (+ calendar) — Shopify's order.
 */
export function ScopeFieldset({
  state,
  ctx,
  labels: t,
  disabled,
  name,
}: {
  state: ReturnType<typeof useExportScope>;
  ctx: ScopeContext;
  labels: ExportLabels;
  disabled: boolean;
  /** Radio group name (unique per dialog). */
  name: string;
}) {
  const { scope, setScope, range, setRange } = state;
  const nf = new Intl.NumberFormat(ctx.locale);
  const dateFmt = new Intl.DateTimeFormat(ctx.locale, { dateStyle: "medium", timeZone: "UTC" });
  const showDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));
  const searchLabel =
    !ctx.filtersActive || ctx.currentCount == null
      ? t.scopeSearchNone
      : fmt(ctx.hasMore ? t.scopeSearchMore : t.scopeSearch, { count: nf.format(ctx.currentCount) });
  return (
    <fieldset disabled={disabled} className="flex flex-col">
      <legend className="mb-1.5 text-[13px] font-medium text-ink">{t.exportSection}</legend>
      <label className={OPTION}>
        <input type="radio" name={name} className={RADIO} checked={scope === "current"} onChange={() => setScope("current")} />
        {t.scopeCurrent}
      </label>
      <label className={OPTION}>
        <input type="radio" name={name} className={RADIO} checked={scope === "all"} onChange={() => setScope("all")} />
        {t.scopeAll}
      </label>
      {state.selectable ? (
        <label className={OPTION}>
          <input
            type="radio"
            name={name}
            className={RADIO}
            checked={scope === "selected"}
            disabled={!state.selectedOk}
            onChange={() => setScope("selected")}
          />
          {fmt(state.selected.length > MAX_SELECTED_IDS ? t.scopeSelectedMax : state.selected.length === 1 ? t.scopeSelectedOne : t.scopeSelected, {
            count: nf.format(state.selected.length),
            max: nf.format(MAX_SELECTED_IDS),
          })}
        </label>
      ) : null}
      <label className={OPTION}>
        <input
          type="radio"
          name={name}
          className={RADIO}
          checked={scope === "search"}
          disabled={!ctx.filtersActive}
          onChange={() => setScope("search")}
        />
        {searchLabel}
      </label>
      <label className={OPTION}>
        <input type="radio" name={name} className={RADIO} checked={scope === "dates"} onChange={() => setScope("dates")} />
        {t.scopeDates}
      </label>
      {scope === "dates" ? (
        <div className="mt-2 rounded-xl border border-line p-3">
          <CalendarRange value={range} onChange={setRange} max={ctx.today} locale={ctx.locale} labels={{ prev: t.prevMonth, next: t.nextMonth }} />
          <p className="mt-3 text-xs text-subdued" aria-live="polite">
            {range.from ? (
              <>
                <span className="sr-only">{t.startDate}: </span>
                <span className="font-medium text-ink">{showDate(range.from)}</span>
                {" – "}
                <span className="sr-only">{t.endDate}: </span>
                <span className="font-medium text-ink">{showDate(range.to ?? range.from)}</span>
              </>
            ) : (
              t.pickRange
            )}
          </p>
        </div>
      ) : null}
    </fieldset>
  );
}

const RADIO = "size-4 shrink-0 accent-primary";
const OPTION = "flex items-center gap-2 py-1 text-[13px] text-ink has-disabled:text-faint";

/** Modal frame: title bar with a close button, scrolling body, footer. */
export function ExportModal({
  dialogRef,
  title,
  closeLabel,
  onClose,
  onDismiss,
  footer,
  children,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  title: string;
  closeLabel: string;
  /** Close button / backdrop click. */
  onClose: () => void;
  /** The dialog closed by any means (Esc included). */
  onDismiss: () => void;
  footer: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onDismiss}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose(); // backdrop
      }}
      className="m-auto max-h-[calc(100dvh-32px)] w-[min(640px,calc(100vw-32px))] overflow-hidden rounded-xl bg-surface p-0 text-ink shadow-[var(--shadow-popover)] backdrop:bg-black/40"
    >
      <div className="flex max-h-[calc(100dvh-32px)] flex-col">
        <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 id={titleId} className="text-sm font-semibold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="grid size-7 place-items-center rounded-lg text-subdued hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <IconX />
          </button>
        </header>
        <div className="flex flex-col gap-4 overflow-y-auto px-4 py-4">{children}</div>
        <footer className="flex items-center justify-end gap-2 border-t border-line px-4 py-3">{footer}</footer>
      </div>
    </dialog>
  );
}

export function ExportDialog({
  labels: t,
  exportUrl,
  filterKeys = TXN_FILTER_KEYS,
  fallbackFileName = "payment_transactions_export.csv",
  ...ctx
}: ScopeContext & {
  exportUrl: string;
  labels: ExportLabels;
  /** Page URL params that are filters/sort (copied into the export request). */
  filterKeys?: readonly string[];
  /** Used when the response has no file name. */
  fallbackFileName?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const abort = useRef<AbortController | null>(null);
  const selection = useSelection();
  const scope = useExportScope(ctx.filtersActive, ctx.month, selection != null);
  const page = useOpenSnapshot();
  const [format, setFormat] = useState<Format>("excel");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const busy = status.kind === "running";
  const nf = new Intl.NumberFormat(ctx.locale);

  function openDialog() {
    page.take();
    setStatus({ kind: "idle" });
    scope.resetForOpen(selection?.snapshot() ?? null);
    dialog.current?.showModal();
  }

  // the selection bar's "Export" button: this dialog, on the ticked rows
  useSelectionAction(
    "csv",
    { order: 0, label: t.exportButton, icon: "csv", disabled: page.isPending, matching: { count: ctx.currentCount, hasMore: ctx.hasMore } },
    openDialog,
  );

  function closeDialog() {
    abort.current?.abort();
    dialog.current?.close();
  }

  async function runExport() {
    if (busy) return;
    if (scope.missingDates) {
      setStatus({ kind: "error", message: t.exportBadRequest });
      return;
    }
    const params = exportParams(scope.scope, scope.range, page.get(), filterKeys, scope.selected);
    params.set("format", format);

    const ac = new AbortController();
    abort.current = ac;
    setStatus({ kind: "running", rows: 0 });
    try {
      const res =
        scope.scope === "selected"
          ? // the ticked rows' ids (several pages of them) can be too long for a URL: the same params as a JSON body
            await fetch(exportUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ params: params.toString() }),
              signal: ac.signal,
              cache: "no-store",
            })
          : await fetch(`${exportUrl}?${params}`, { signal: ac.signal, cache: "no-store" });
      const type = res.headers.get("content-type") ?? "";
      // An expired session is redirected to the login page by the proxy (fetch follows it) or rejected with 401.
      if (res.status === 401 || res.redirected) throw new DialogError(t.exportUnauthorized);
      if (res.status === 400) throw new DialogError(t.exportBadRequest);
      if (!res.ok || !res.body || !type.includes("text/csv")) throw new DialogError(t.exportFailed);
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let lines = 0;
      let quoted = false; // a line break inside a quoted cell (a multi-line note) isn't a new row
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value as Uint8Array<ArrayBuffer>);
        for (let i = 0; i < value.length; i++) {
          if (value[i] === 34) quoted = !quoted;
          else if (value[i] === 10 && !quoted) lines++;
        }
        setStatus({ kind: "running", rows: Math.max(0, lines - 1) });
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackFileName;
      const url = URL.createObjectURL(new Blob(chunks, { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setStatus({ kind: "done", rows: Math.max(0, lines - 1) });
    } catch (e) {
      if (ac.signal.aborted) setStatus({ kind: "idle" });
      else setStatus({ kind: "error", message: e instanceof DialogError ? e.message : t.exportFailed });
    } finally {
      if (abort.current === ac) abort.current = null;
    }
  }

  return (
    <>
      <Button variant="primary" onClick={openDialog} disabled={page.isPending}>
        {t.exportButton}
      </Button>
      <ExportModal
        dialogRef={dialog}
        title={t.exportTitle}
        closeLabel={t.close}
        onClose={closeDialog}
        onDismiss={() => abort.current?.abort()}
        footer={
          <>
            <p className="mr-auto text-xs text-subdued tnum" aria-live="polite">
              {status.kind === "running" ? (status.rows ? fmt(t.exportProgress, { count: nf.format(status.rows) }) : t.exportPreparing) : null}
            </p>
            <Button onClick={closeDialog}>{status.kind === "done" ? t.close : t.cancel}</Button>
            <Button variant="primary" onClick={runExport} disabled={busy || scope.missingDates} aria-busy={busy || undefined}>
              {busy ? <Spinner /> : <IconUpload />}
              {t.exportItems}
            </Button>
          </>
        }
      >
        <ScopeFieldset state={scope} ctx={ctx} labels={t} disabled={busy} name="csv-scope" />

        <fieldset disabled={busy} className="flex flex-col">
          <legend className="mb-1.5 text-[13px] font-medium text-ink">{t.exportAs}</legend>
          <label className={OPTION}>
            <input type="radio" name="csv-format" className={RADIO} checked={format === "excel"} onChange={() => setFormat("excel")} />
            {t.formatExcel}
          </label>
          <label className={OPTION}>
            <input type="radio" name="csv-format" className={RADIO} checked={format === "plain"} onChange={() => setFormat("plain")} />
            {t.formatPlain}
          </label>
        </fieldset>

        {status.kind === "error" ? <Banner tone="critical" title={status.message} /> : null}
        {status.kind === "done" ? <Banner tone="success" title={fmt(t.exportDone, { count: nf.format(status.rows) })} /> : null}
      </ExportModal>
    </>
  );
}

export function IconUpload() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M10 13V3.5M6.5 7 10 3.5 13.5 7M4 12.5v2.5a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 16 15v-2.5" />
    </svg>
  );
}

export function Spinner() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" className="animate-spin" aria-hidden>
      <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2" opacity=".25" />
      <path d="M17 10a7 7 0 0 0-7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
