"use client";

import { useId, useRef, useState } from "react";
import { useSelection, useSelectionAction } from "@/components/client/selection";
import { Banner, Button, cx, iconOnlyBelowSm, labelBelowSm } from "@/components/ui/primitives";
import { fmt } from "@/lib/i18n/config";
import {
  ExportModal,
  exportParams,
  IconUpload,
  ScopeFieldset,
  Spinner,
  useExportScope,
  useOpenSnapshot,
  type ExportLabels,
  DialogError,
  TXN_FILTER_KEYS,
  type ScopeContext,
} from "./export-dialog";
import { hiddenInSheetsMenu, useSheetsMenuItem } from "./sheets-menu";

/**
 * "Export to Sheets" button + modal. Same scopes as the CSV export, plus a picker for the spreadsheet tab
 * (loaded from the route's GET each time the dialog opens; the last choice is remembered per store).
 * The server reads the transactions and upserts them into that tab, streaming NDJSON progress events
 * (app/[lang]/(app)/s/[store]/payouts/transactions/sheet/route.ts).
 */

export type SheetLabels = Record<
  | "sheetButton"
  /** The selection bar's button on phones ("Sheets"). */
  | "sheetButtonShort"
  | "sheetTitle"
  | "sheetDestination"
  | "sheetTab"
  | "sheetOpen"
  | "sheetHowItWorks"
  | "sheetShareWith"
  | "sheetNotConfigured"
  | "sheetSetupHint"
  | "sheetSubmit"
  | "sheetReading"
  | "sheetWriting"
  | "sheetDone"
  | "sheetTabLabel"
  | "sheetTabsLoading"
  | "sheetNewTab"
  | "sheetSkipped"
  | "sheetAuto",
  string
> & {
  /** Error text by server error code ("sheet_forbidden" …); may use {email}, {tab}, {message}. */
  errors: Record<string, string>;
};

/** Where this store's rows go (no secrets: the service account's email is shown so the sheet can be shared with it). */
export type SheetInfo = {
  configured: boolean;
  /** The store's default tab (its label). */
  tab: string;
  /** Spreadsheet URL (null when not configured). */
  url: string | null;
  account: string | null;
  /** Environment variables still to set, already worded for display. */
  missing: string[];
  /** This month's tab when the daily automatic export is on (null = off). */
  autoTab: string | null;
};

type TabInfo = { title: string; url: string };
type Tabs =
  | { state: "idle" | "loading" }
  | {
      state: "ready";
      list: TabInfo[];
      defaultTab: string;
      autoTab: string | null;
      /** The filtered month's tab when it doesn't exist yet (offered as "… (new tab)"). */
      newMonthTab: string | null;
    }
  | { state: "error"; message: string };

type Status =
  | { kind: "idle" }
  | { kind: "reading"; rows: number }
  | { kind: "writing"; rows: number }
  | { kind: "done"; appended: number; updated: number; unchanged: number; url: string; skipped: string[] }
  | { kind: "error"; message: string };

type ServerEvent =
  | { type: "progress"; rows: number }
  | { type: "writing"; rows: number }
  | { type: "done"; appended: number; updated: number; unchanged: number; url: string; skippedColumns?: string[] }
  | { type: "error"; code: string; message: string };

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* private mode / blocked storage: the default tab is used next time */
  }
}

export function SheetExportDialog({
  sheetUrl,
  storageKey,
  sheet,
  labels: t,
  sheetLabels: s,
  filterKeys = TXN_FILTER_KEYS,
  tabMonth,
  ...ctx
}: ScopeContext & {
  /** Page URL params that are filters/sort (copied into the export request). */
  filterKeys?: readonly string[];
  /**
   * "YYYY-MM" whose month tab the picker opens on, for a page whose date range is a calendar month but that has
   * no Month filter (so `month` stays null and the scope doesn't jump to "matching your search"). Default: `month`.
   */
  tabMonth?: string | null;
  /** Route Handler path, e.g. "/en/s/sol/payouts/transactions/sheet". */
  sheetUrl: string;
  /** localStorage key remembering the picked tab (per store). */
  storageKey: string;
  sheet: SheetInfo;
  labels: ExportLabels;
  sheetLabels: SheetLabels;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const abort = useRef<AbortController | null>(null);
  const selectId = useId();
  const selection = useSelection();
  const scope = useExportScope(ctx.filtersActive, ctx.month, selection != null);
  const page = useOpenSnapshot();
  const loadSeq = useRef(0);
  const openMonth = useRef<string | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [tabs, setTabs] = useState<Tabs>({ state: "idle" });
  const [tab, setTab] = useState(sheet.tab);
  const busy = status.kind === "reading" || status.kind === "writing";
  const nf = new Intl.NumberFormat(ctx.locale);

  function errorText(code: string | undefined, message: string | undefined, tabName = tab): string {
    const template = code ? s.errors[code] : undefined;
    if (template) return fmt(template, { email: sheet.account ?? "", tab: tabName, message: message ?? "" });
    if (code === "unauthorized") return t.exportUnauthorized;
    if (code === "bad_request") return t.exportBadRequest;
    return t.exportFailed;
  }

  /** month = the page's Month filter when the dialog opened. Only the latest call may apply its result. */
  async function loadTabs(month: string | null) {
    const seq = ++loadSeq.current;
    setTabs({ state: "loading" });
    try {
      const res = await fetch(month ? `${sheetUrl}?month=${encodeURIComponent(month)}` : sheetUrl, { cache: "no-store" });
      if (res.status === 401 || res.redirected) throw new DialogError(t.exportUnauthorized);
      const body = (await res.json().catch(() => null)) as {
        tabs?: TabInfo[];
        defaultTab?: string;
        monthTab?: string | null;
        newMonthTab?: string | null;
        autoTab?: string | null;
        code?: string;
        message?: string;
      } | null;
      if (seq !== loadSeq.current) return; // a newer open/reload superseded this one
      if (!res.ok || !body?.tabs) throw new DialogError(errorText(body?.code, body?.message, sheet.tab));
      const list = body.tabs;
      const defaultTab = body.defaultTab || sheet.tab;
      const monthTab = list.find((x) => body.monthTab && x.title === body.monthTab)?.title;
      const newMonthTab = month && !monthTab ? (body.newMonthTab ?? null) : null;
      const remembered = list.find((x) => x.title === readStored(storageKey))?.title;
      // Month filter on: that month's tab ("SOL Footwear 10/26"), created if missing.
      // Otherwise: last choice → this month's tab → the store's tab → that tab, to be created.
      const pick = month
        ? (monthTab ?? newMonthTab ?? remembered ?? defaultTab)
        : (remembered ?? monthTab ?? list.find((x) => sameName(x.title, defaultTab))?.title ?? defaultTab);
      setTab(pick);
      setTabs({ state: "ready", list, defaultTab, autoTab: body.autoTab ?? null, newMonthTab });
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setTabs({ state: "error", message: e instanceof DialogError ? e.message : t.exportFailed });
    }
  }

  function openDialog() {
    if (!busy) {
      // The page is committed here (the button is disabled while a filter change loads), so the month,
      // the tab picked for it and the rows exported (page.get()) all come from this one URL.
      page.take();
      const month = tabMonth ?? ctx.month;
      openMonth.current = month;
      setStatus({ kind: "idle" });
      if (sheet.configured) void loadTabs(month);
      // the selection is the one of this open (a running export keeps the rows it was started with)
      scope.resetForOpen(selection?.snapshot() ?? null);
    }
    dialog.current?.showModal();
  }

  // the selection bar's "Export to Sheets" button: this dialog, on the ticked rows
  useSelectionAction(
    "sheet",
    {
      order: 1,
      label: s.sheetButton,
      shortLabel: s.sheetButtonShort,
      icon: "sheet",
      disabled: page.isPending,
      matching: { count: ctx.currentCount, hasMore: ctx.hasMore },
    },
    openDialog,
  );

  function closeDialog() {
    abort.current?.abort();
    dialog.current?.close();
  }

  function pickTab(title: string) {
    setTab(title);
    // A tab picked for a filtered month isn't the default for later, unfiltered exports.
    if (!openMonth.current) writeStored(storageKey, title);
    if (status.kind === "done" || status.kind === "error") setStatus({ kind: "idle" });
  }

  function apply(event: ServerEvent): boolean {
    switch (event.type) {
      case "progress":
        setStatus({ kind: "reading", rows: event.rows });
        return false;
      case "writing":
        setStatus({ kind: "writing", rows: event.rows });
        return false;
      case "done":
        setStatus({
          kind: "done",
          appended: event.appended,
          updated: event.updated,
          unchanged: event.unchanged,
          url: event.url,
          skipped: event.skippedColumns ?? [],
        });
        return true;
      case "error":
        throw new DialogError(errorText(event.code, event.message));
    }
  }

  async function run() {
    if (busy || !sheet.configured || tabs.state !== "ready") return;
    if (scope.missingDates) {
      setStatus({ kind: "error", message: t.exportBadRequest });
      return;
    }
    const ac = new AbortController();
    abort.current = ac;
    setStatus({ kind: "reading", rows: 0 });
    try {
      const res = await fetch(sheetUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ params: exportParams(scope.scope, scope.range, page.get(), filterKeys, scope.selected).toString(), tab }),
        signal: ac.signal,
        cache: "no-store",
      });
      // An expired session is redirected to the login page by the proxy (fetch follows it) or rejected with 401.
      if (res.status === 401 || res.redirected) throw new DialogError(t.exportUnauthorized);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { code?: string; message?: string } | null;
        throw new DialogError(errorText(body?.code, body?.message));
      }
      if (!res.body || !(res.headers.get("content-type") ?? "").includes("ndjson")) throw new DialogError(t.exportFailed);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let finished = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (line) finished = apply(JSON.parse(line) as ServerEvent) || finished;
        }
      }
      if (!finished) throw new DialogError(t.exportFailed);
    } catch (e) {
      if (ac.signal.aborted) setStatus({ kind: "idle" });
      else setStatus({ kind: "error", message: e instanceof DialogError ? e.message : t.exportFailed });
    } finally {
      if (abort.current === ac) abort.current = null;
    }
  }

  const progress =
    status.kind === "reading"
      ? status.rows
        ? fmt(s.sheetReading, { count: nf.format(status.rows) })
        : t.exportPreparing
      : status.kind === "writing"
        ? fmt(s.sheetWriting, { count: nf.format(status.rows) })
        : null;

  const autoTab = tabs.state === "ready" ? tabs.autoTab : sheet.autoTab;
  const tabUrl = tabs.state === "ready" ? (tabs.list.find((x) => x.title === tab)?.url ?? sheet.url) : sheet.url;
  const options =
    tabs.state === "ready"
      ? [
          ...tabs.list.map((x) => ({ value: x.title, label: x.title })),
          ...(tabs.newMonthTab ? [{ value: tabs.newMonthTab, label: fmt(s.sheetNewTab, { tab: tabs.newMonthTab }) }] : []),
          ...(tabs.list.some((x) => sameName(x.title, tabs.defaultTab)) ? [] : [{ value: tabs.defaultTab, label: fmt(s.sheetNewTab, { tab: tabs.defaultTab }) }]),
        ]
      : [];

  return (
    <>
      <SheetButton label={s.sheetButton} onClick={openDialog} disabled={page.isPending} />
      <ExportModal
        dialogRef={dialog}
        title={s.sheetTitle}
        closeLabel={t.close}
        onClose={closeDialog}
        onDismiss={() => abort.current?.abort()}
        footer={
          <>
            <p className="mr-auto text-xs text-subdued tnum" aria-live="polite">
              {progress}
            </p>
            <Button onClick={closeDialog}>{status.kind === "done" ? t.close : t.cancel}</Button>
            <Button
              variant="primary"
              onClick={run}
              disabled={busy || !sheet.configured || tabs.state !== "ready" || scope.missingDates}
              aria-busy={busy || undefined}
            >
              {busy ? <Spinner /> : <IconUpload />}
              {s.sheetSubmit}
            </Button>
          </>
        }
      >
        <section className="flex flex-col">
          <h3 className="mb-1.5 text-[13px] font-medium text-ink">{s.sheetDestination}</h3>
          {sheet.configured ? (
            <div className="rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                <IconSheet />
                <label htmlFor={selectId} className="font-medium">
                  {s.sheetTabLabel}
                </label>
                {tabs.state === "ready" ? (
                  <select
                    id={selectId}
                    value={tab}
                    onChange={(e) => pickTab(e.target.value)}
                    disabled={busy}
                    className="h-8 max-w-full min-w-40 rounded-lg border border-line-strong bg-surface px-2 text-[13px] text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
                  >
                    {options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span id={selectId} className="inline-flex h-8 items-center gap-1.5 text-subdued" aria-live="polite">
                    {tabs.state === "loading" ? (
                      <>
                        <Spinner />
                        {s.sheetTabsLoading}
                      </>
                    ) : (
                      `“${tab}”`
                    )}
                  </span>
                )}
                {tabUrl ? (
                  <a href={tabUrl} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                    {s.sheetOpen} ↗
                  </a>
                ) : null}
              </div>
              <p className="mt-2 text-xs text-subdued">{s.sheetHowItWorks}</p>
              {autoTab ? <p className="mt-1 text-xs font-medium text-ink">{fmt(s.sheetAuto, { tab: autoTab })}</p> : null}
              {sheet.account ? <p className="mt-1 text-xs break-all text-subdued">{fmt(s.sheetShareWith, { email: sheet.account })}</p> : null}
            </div>
          ) : (
            <Banner tone="warning" title={s.sheetNotConfigured}>
              {fmt(s.sheetSetupHint, { vars: sheet.missing.join(", ") })}
              {sheet.account ? <p className="mt-1 break-all">{fmt(s.sheetShareWith, { email: sheet.account })}</p> : null}
            </Banner>
          )}
          {tabs.state === "error" ? (
            <div className="mt-2">
              <Banner tone="critical" title={tabs.message} />
            </div>
          ) : null}
        </section>

        <ScopeFieldset state={scope} ctx={ctx} labels={t} disabled={busy || !sheet.configured} name="sheet-scope" />

        {status.kind === "error" ? <Banner tone="critical" title={status.message} /> : null}
        {status.kind === "done" ? (
          <Banner
            tone="success"
            title={fmt(s.sheetDone, {
              appended: nf.format(status.appended),
              updated: nf.format(status.updated),
              unchanged: nf.format(status.unchanged),
            })}
          >
            {status.skipped.length ? <p className="text-xs text-subdued">{fmt(s.sheetSkipped, { columns: status.skipped.join(", ") })}</p> : null}
            <a href={status.url} target="_blank" rel="noopener noreferrer" className="font-medium text-accent hover:underline">
              {s.sheetOpen} ↗
            </a>
          </Banner>
        ) : null}
      </ExportModal>
    </>
  );
}

/**
 * The "Export to Sheets" trigger: icon-only on phones (the label stays for screen readers and as the tooltip),
 * so a page header's actions fit one row. Render it `disabled` as the Suspense fallback while the dialog's data loads.
 * Inside a SheetsMenu it is a text item of that menu on phones instead (the button hides there).
 */
export function SheetButton({ label, onClick, disabled }: { label: string; onClick?: () => void; disabled?: boolean }) {
  const inMenu = useSheetsMenuItem("sheet", label, onClick, Boolean(disabled));
  return (
    <Button onClick={onClick} disabled={disabled} title={label} className={cx(iconOnlyBelowSm, inMenu && hiddenInSheetsMenu)}>
      <IconSheet />
      <span className={labelBelowSm}>{label}</span>
    </Button>
  );
}

/** Spreadsheet grid glyph. */
function IconSheet() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden className="shrink-0">
      <rect x="3.5" y="2.5" width="13" height="15" rx="1.5" />
      <path d="M3.5 7.5h13M3.5 12.5h13M8.5 7.5v10" />
    </svg>
  );
}
