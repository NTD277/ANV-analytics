"use client";

import { useId, useRef, useState } from "react";
import { CalendarRange, type CalendarRangeValue } from "@/components/client/calendar-range";
import { IconX } from "@/components/ui/icons";
import { Banner, Button } from "@/components/ui/primitives";
import { fmt } from "@/lib/i18n/config";

/**
 * "Export" button + Shopify-style "Export items" modal (native <dialog>: focus trap, Esc, backdrop click).
 * Downloads the CSV from the export Route Handler with fetch() so it can show progress (rows received)
 * and errors, then saves it with a temporary object URL.
 */

export type ExportLabels = Record<
  | "exportButton"
  | "exportTitle"
  | "close"
  | "exportSection"
  | "scopeCurrent"
  | "scopeAll"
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

type Scope = "current" | "all" | "search" | "dates";
type Format = "excel" | "plain";
type Status = { kind: "idle" } | { kind: "running"; rows: number } | { kind: "done"; rows: number } | { kind: "error"; message: string };

/** Filter / sort / cursor params copied from the page URL into the export URL. */
const FILTER_KEYS = ["type", "payout_status", "range", "from", "to", "dir"];

export function ExportDialog({
  exportUrl,
  currentCount,
  hasMore,
  filtersActive,
  today,
  locale,
  labels: t,
}: {
  /** Route Handler path, e.g. "/en/s/sol/payouts/transactions/export". */
  exportUrl: string;
  /** Rows on the current page and whether more pages exist (for "N+ items matching your search"). */
  currentCount: number;
  hasMore: boolean;
  filtersActive: boolean;
  /** Today in the shop timezone (calendar max). */
  today: string;
  /** BCP-47 locale for numbers and calendar names. */
  locale: string;
  labels: ExportLabels;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const abort = useRef<AbortController | null>(null);
  const titleId = useId();
  const [scope, setScope] = useState<Scope>("current");
  const [format, setFormat] = useState<Format>("excel");
  const [range, setRange] = useState<CalendarRangeValue>({ from: null, to: null });
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const busy = status.kind === "running";
  const nf = new Intl.NumberFormat(locale);
  const dateFmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const showDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));

  function openDialog() {
    setStatus({ kind: "idle" });
    if (!filtersActive && scope === "search") setScope("current");
    dialog.current?.showModal();
  }

  function closeDialog() {
    abort.current?.abort();
    dialog.current?.close();
  }

  async function runExport() {
    if (busy) return;
    if (scope === "dates" && !range.from) {
      setStatus({ kind: "error", message: t.exportBadRequest });
      return;
    }
    const page = new URLSearchParams(window.location.search);
    const params = new URLSearchParams();
    for (const k of FILTER_KEYS) page.getAll(k).forEach((v) => params.append(k, v));
    if (scope === "current") {
      for (const k of ["after", "before"]) {
        const v = page.get(k);
        if (v) params.set(k, v);
      }
    }
    params.set("scope", scope);
    params.set("format", format);
    if (scope === "dates" && range.from) {
      params.set("efrom", range.from);
      params.set("eto", range.to ?? range.from);
    }

    const ac = new AbortController();
    abort.current = ac;
    setStatus({ kind: "running", rows: 0 });
    try {
      const res = await fetch(`${exportUrl}?${params}`, { signal: ac.signal, cache: "no-store" });
      const type = res.headers.get("content-type") ?? "";
      // An expired session is redirected to the login page by the proxy (fetch follows it) or rejected with 401.
      if (res.status === 401 || res.redirected) throw new Error(t.exportUnauthorized);
      if (res.status === 400) throw new Error(t.exportBadRequest);
      if (!res.ok || !res.body || !type.includes("text/csv")) throw new Error(t.exportFailed);
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let lines = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value as Uint8Array<ArrayBuffer>);
        for (let i = 0; i < value.length; i++) if (value[i] === 10) lines++;
        setStatus({ kind: "running", rows: Math.max(0, lines - 1) });
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "payment_transactions_export.csv";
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
      else setStatus({ kind: "error", message: e instanceof Error && e.message && e.message !== "Failed to fetch" ? e.message : t.exportFailed });
    } finally {
      if (abort.current === ac) abort.current = null;
    }
  }

  const searchLabel = !filtersActive
    ? t.scopeSearchNone
    : fmt(hasMore ? t.scopeSearchMore : t.scopeSearch, { count: nf.format(currentCount) });
  const radio = "size-4 shrink-0 accent-primary";
  const option = "flex items-center gap-2 py-1 text-[13px] text-ink has-disabled:text-faint";

  return (
    <>
      <Button variant="primary" onClick={openDialog}>
        {t.exportButton}
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => abort.current?.abort()}
        onClick={(e) => {
          if (e.target === dialog.current) closeDialog(); // backdrop
        }}
        className="m-auto max-h-[calc(100dvh-32px)] w-[min(640px,calc(100vw-32px))] overflow-hidden rounded-xl bg-surface p-0 text-ink shadow-[var(--shadow-popover)] backdrop:bg-black/40"
      >
        <div className="flex max-h-[calc(100dvh-32px)] flex-col">
          <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 id={titleId} className="text-sm font-semibold">
              {t.exportTitle}
            </h2>
            <button
              type="button"
              onClick={closeDialog}
              aria-label={t.close}
              className="grid size-7 place-items-center rounded-lg text-subdued hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <IconX />
            </button>
          </header>

          <div className="flex flex-col gap-4 overflow-y-auto px-4 py-4">
            <fieldset disabled={busy} className="flex flex-col">
              <legend className="mb-1.5 text-[13px] font-medium text-ink">{t.exportSection}</legend>
              <label className={option}>
                <input type="radio" name="scope" className={radio} checked={scope === "current"} onChange={() => setScope("current")} />
                {t.scopeCurrent}
              </label>
              <label className={option}>
                <input type="radio" name="scope" className={radio} checked={scope === "all"} onChange={() => setScope("all")} />
                {t.scopeAll}
              </label>
              <label className={option}>
                <input
                  type="radio"
                  name="scope"
                  className={radio}
                  checked={scope === "search"}
                  disabled={!filtersActive}
                  onChange={() => setScope("search")}
                />
                {searchLabel}
              </label>
              <label className={option}>
                <input type="radio" name="scope" className={radio} checked={scope === "dates"} onChange={() => setScope("dates")} />
                {t.scopeDates}
              </label>
              {scope === "dates" ? (
                <div className="mt-2 rounded-xl border border-line p-3">
                  <CalendarRange
                    value={range}
                    onChange={setRange}
                    max={today}
                    locale={locale}
                    labels={{ prev: t.prevMonth, next: t.nextMonth }}
                  />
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

            <fieldset disabled={busy} className="flex flex-col">
              <legend className="mb-1.5 text-[13px] font-medium text-ink">{t.exportAs}</legend>
              <label className={option}>
                <input type="radio" name="format" className={radio} checked={format === "excel"} onChange={() => setFormat("excel")} />
                {t.formatExcel}
              </label>
              <label className={option}>
                <input type="radio" name="format" className={radio} checked={format === "plain"} onChange={() => setFormat("plain")} />
                {t.formatPlain}
              </label>
            </fieldset>

            {status.kind === "error" ? <Banner tone="critical" title={status.message} /> : null}
            {status.kind === "done" ? <Banner tone="success" title={fmt(t.exportDone, { count: nf.format(status.rows) })} /> : null}
          </div>

          <footer className="flex items-center justify-end gap-2 border-t border-line px-4 py-3">
            <p className="mr-auto text-xs text-subdued tnum" aria-live="polite">
              {status.kind === "running" ? (status.rows ? fmt(t.exportProgress, { count: nf.format(status.rows) }) : t.exportPreparing) : null}
            </p>
            <Button onClick={closeDialog}>{status.kind === "done" ? t.close : t.cancel}</Button>
            <Button variant="primary" onClick={runExport} disabled={busy || (scope === "dates" && !range.from)} aria-busy={busy || undefined}>
              {busy ? <Spinner /> : <IconUpload />}
              {t.exportItems}
            </Button>
          </footer>
        </div>
      </dialog>
    </>
  );
}

function IconUpload() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M10 13V3.5M6.5 7 10 3.5 13.5 7M4 12.5v2.5a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 16 15v-2.5" />
    </svg>
  );
}

function Spinner() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" className="animate-spin" aria-hidden>
      <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2" opacity=".25" />
      <path d="M17 10a7 7 0 0 0-7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
