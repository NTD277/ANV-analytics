"use client";

import { useId, useRef, useState } from "react";
import { useUrlState } from "@/components/client/url-state";
import { Banner, Button, cx, iconOnlyBelowSm, labelBelowSm } from "@/components/ui/primitives";
import { groupByAdmin, hasAdminEmails } from "@/lib/admin-groups";
import { fmt } from "@/lib/i18n/config";
import { DialogError, ExportModal, IconUpload, Spinner } from "./export-dialog";
import { hiddenInSheetsMenu, useSheetsMenuItem } from "./sheets-menu";

/**
 * "Export all stores" button + modal: pick a month and the connected stores, then each store's Order
 * transactions of that month are upserted into its own month tab ("SOL Footwear 10/26", created when missing).
 * The stores are grouped by the owner's Shopify login email (LOGIN_EMAIL); a group's checkbox ticks all of its stores.
 * Store list: GET /[lang]/export-sheets?month=…; export: POST (NDJSON progress per store).
 */

export type AllStoresLabels = Record<
  | "allButton"
  | "allTitle"
  | "allMonth"
  | "allStores"
  | "allSelectAll"
  | "allSelectNone"
  | "allAdminUnknown"
  | "allGroupSelect"
  | "allGroupSelectNoEmail"
  | "allGroupCountOne"
  | "allGroupCount"
  | "allHint"
  | "allTabNew"
  | "allOpenTab"
  | "allSubmit"
  | "allLoading"
  | "allNoStores"
  | "allWaiting"
  | "allReading"
  | "allWriting"
  | "allDone"
  | "allSummary"
  | "allReason_store_not_ready"
  | "allReason_payments_scopes"
  | "allReason_payments_inactive"
  | "allReason_not_configured"
  | "allReason_future_month"
  | "allReason_sheet_error"
  | "allReason_not_found"
  | "allReason_paypal_not_configured"
  | "allWarn_history_60_days"
  | "allTooLarge"
  | "allFailed"
  | "allNoResult"
  | "allCancelled"
  | "allListFailed"
  | "close"
  | "cancel"
  | "exportFailed"
  | "exportUnauthorized",
  string
> & {
  /** Error text by server error code (the Export to Sheets ones); may use {email}, {tab}, {message}. */
  errors: Record<string, string>;
};

type StoreInfo = {
  id: string;
  name: string;
  domain: string;
  loginEmail: string | null;
  eligible: boolean;
  reason: string | null;
  detail: string | null;
  warning?: string | null;
  tab: string | null;
  tabExists: boolean;
  url: string | null;
};

type List = { state: "idle" | "loading" } | { state: "ready"; stores: StoreInfo[] } | { state: "error"; message: string };

type RowState =
  | { kind: "waiting" }
  | { kind: "reading" | "writing"; rows: number }
  | { kind: "done"; appended: number; updated: number; unchanged: number; url: string; tab: string }
  | { kind: "error"; message: string }
  | { kind: "cancelled" };

type ServerEvent =
  | { type: "progress"; store: string; phase: "reading" | "writing"; rows: number }
  | { type: "done"; store: string; appended: number; updated: number; unchanged: number; url: string; tab: string }
  | { type: "error"; store: string; code: string; message: string }
  | { type: "end" };

export function AllStoresSheetDialog({
  endpoint,
  defaultMonth,
  months,
  locale,
  account,
  dataset = "transactions",
  labels: t,
}: {
  /** Route Handler path, e.g. "/en/export-sheets". */
  endpoint: string;
  /** What is exported: Order transactions (default), Orders or the PayPal account — each has its own spreadsheet. */
  dataset?: "transactions" | "orders" | "paypal" | "paypalAccount";
  /** "YYYY-MM": the page's Month filter, else this month. */
  defaultMonth: string;
  /** Newest first. */
  months: { value: string; label: string }[];
  locale: string;
  /** Service account email (for the "share the sheet with …" error). */
  account: string | null;
  labels: AllStoresLabels;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const abort = useRef<AbortController | null>(null);
  const loadSeq = useRef(0);
  // While a page filter change loads, defaultMonth still belongs to the previous page: wait for it.
  const { isPending } = useUrlState();
  const monthId = useId();
  const groupId = useId();
  const [month, setMonth] = useState(defaultMonth);
  const [list, setList] = useState<List>({ state: "idle" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const nf = new Intl.NumberFormat(locale);
  const stores = list.state === "ready" ? list.stores : [];
  const finished = !running && Object.keys(rows).length > 0;

  function errorText(code: string | undefined, message: string | undefined, tab: string): string {
    if (code === "too_large") return t.allTooLarge;
    // a store that changed since the list was loaded reports its reason code
    const reason = code ? (t as Record<string, string>)[`allReason_${code}`] : undefined;
    if (reason) return fmt(reason, { detail: message ?? "" });
    const template = code ? t.errors[code] : undefined;
    if (template) return fmt(template, { email: account ?? "", tab, message: message ?? "" });
    return message ? fmt(t.allFailed, { message }) : t.allNoResult;
  }

  /** Loads the store list for `m`; keeps the selection where still possible (all eligible stores the first time). */
  async function load(m: string, keep: Set<string> | null) {
    const seq = ++loadSeq.current;
    setList({ state: "loading" });
    try {
      const res = await fetch(`${endpoint}?month=${encodeURIComponent(m)}&dataset=${dataset}`, { cache: "no-store" });
      if (res.status === 401 || res.redirected) throw new DialogError(t.exportUnauthorized);
      const body = (await res.json().catch(() => null)) as { stores?: StoreInfo[] } | null;
      if (seq !== loadSeq.current) return;
      if (!res.ok || !body?.stores) throw new DialogError(t.allListFailed);
      const eligible = body.stores.filter((s) => s.eligible).map((s) => s.id);
      setSelected(new Set(keep ? eligible.filter((id) => keep.has(id)) : eligible));
      setList({ state: "ready", stores: body.stores });
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setList({ state: "error", message: e instanceof DialogError ? e.message : t.allListFailed });
    }
  }

  function openDialog() {
    if (!running) {
      setMonth(defaultMonth);
      setRows({});
      setFailure(null);
      void load(defaultMonth, null);
    }
    dialog.current?.showModal();
  }

  function closeDialog() {
    abort.current?.abort();
    dialog.current?.close();
  }

  function pickMonth(m: string) {
    setMonth(m);
    setRows({});
    setFailure(null);
    // keep the ticks only once a list was shown (picking a month while the first list loads selects all)
    void load(m, list.state === "ready" ? selected : null);
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** Ticks (or unticks) every eligible store of one login email. */
  function toggleGroup(ids: string[], on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function run() {
    if (running || !selected.size) return;
    const ids = stores.filter((s) => s.eligible && selected.has(s.id)).map((s) => s.id);
    if (!ids.length) return;
    const ac = new AbortController();
    abort.current = ac;
    setRunning(true);
    setFailure(null);
    setRows(Object.fromEntries(ids.map((id) => [id, { kind: "waiting" } as RowState])));
    const tabOf = (id: string) => stores.find((s) => s.id === id)?.tab ?? "";
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ month, stores: ids, dataset }),
        signal: ac.signal,
        cache: "no-store",
      });
      if (res.status === 401 || res.redirected) throw new DialogError(t.exportUnauthorized);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new DialogError(body?.message ? `${t.exportFailed} (${body.message})` : t.exportFailed);
      }
      if (!res.body || !(res.headers.get("content-type") ?? "").includes("ndjson")) throw new DialogError(t.exportFailed);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let ended = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const e = JSON.parse(line) as ServerEvent;
          if (e.type === "end") ended = true;
          else if (e.type === "progress") setRows((r) => ({ ...r, [e.store]: { kind: e.phase, rows: e.rows } }));
          else if (e.type === "done")
            setRows((r) => ({ ...r, [e.store]: { kind: "done", appended: e.appended, updated: e.updated, unchanged: e.unchanged, url: e.url, tab: e.tab } }));
          else if (e.type === "error") setRows((r) => ({ ...r, [e.store]: { kind: "error", message: errorText(e.code, e.message, tabOf(e.store)) } }));
        }
      }
      if (!ended) throw new DialogError(t.exportFailed);
    } catch (e) {
      if (!ac.signal.aborted) setFailure(e instanceof DialogError ? e.message : t.exportFailed);
    } finally {
      // Stores without a final result: cancelled by the user, or nothing came back for them.
      const cancelled = ac.signal.aborted;
      setRows((r) =>
        Object.fromEntries(
          Object.entries(r).map(([id, s]) => [
            id,
            s.kind === "done" || s.kind === "error" ? s : cancelled ? ({ kind: "cancelled" } as RowState) : ({ kind: "error", message: t.allNoResult } as RowState),
          ]),
        ),
      );
      if (abort.current === ac) abort.current = null;
      setRunning(false);
    }
  }

  const eligibleIds = stores.filter((s) => s.eligible).map((s) => s.id);
  const count = eligibleIds.filter((id) => selected.has(id)).length;
  const results = Object.values(rows);
  const okCount = results.filter((r) => r.kind === "done").length;
  const groups = groupByAdmin(stores, (s) => s.loginEmail);
  const headed = hasAdminEmails(groups);

  function storeItem(s: StoreInfo) {
    const row = rows[s.id];
    const reason = s.reason ? fmt((t as Record<string, string>)[`allReason_${s.reason}`] ?? s.reason, { detail: s.detail ?? "" }) : null;
    return (
      <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
        <label className={`flex min-w-0 flex-[1_1_12rem] items-center gap-2.5 ${s.eligible ? "cursor-pointer" : "opacity-60"}`}>
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-primary"
            checked={s.eligible && selected.has(s.id)}
            disabled={!s.eligible || running}
            onChange={() => toggle(s.id)}
          />
          <span className="min-w-0">
            <span className="block truncate text-[13px] font-medium text-ink">{s.name}</span>
            <span className="block truncate text-xs text-subdued">{s.domain}</span>
          </span>
        </label>
        <div className="flex max-w-full min-w-0 flex-col items-start text-left text-xs break-words sm:items-end sm:text-right">
          {s.eligible && s.tab ? (
            <span className="flex items-center gap-1.5">
              {s.url && s.tabExists ? (
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="font-medium text-accent hover:underline">
                  {s.tab} ↗
                </a>
              ) : (
                <span className="font-medium text-ink">{s.tab}</span>
              )}
              {!s.tabExists ? (
                <span className="rounded-md bg-badge-info px-1.5 py-px text-[11px] font-medium text-badge-info-ink">{t.allTabNew}</span>
              ) : null}
            </span>
          ) : null}
          {reason ? <span className="text-[#8e0b21]">{reason}</span> : null}
          {s.eligible && s.warning ? (
            <span className="text-badge-warning-ink">{(t as Record<string, string>)[`allWarn_${s.warning}`] ?? s.warning}</span>
          ) : null}
          <RowProgress row={row} labels={t} nf={nf} />
        </div>
      </li>
    );
  }

  return (
    <>
      <AllStoresButton label={t.allButton} onClick={openDialog} disabled={isPending && !running} />
      <ExportModal
        dialogRef={dialog}
        title={t.allTitle}
        closeLabel={t.close}
        onClose={closeDialog}
        onDismiss={() => abort.current?.abort()}
        footer={
          <>
            <p className="mr-auto text-xs text-subdued tnum" aria-live="polite">
              {finished ? fmt(t.allSummary, { ok: nf.format(okCount), total: nf.format(results.length) }) : null}
            </p>
            <Button onClick={closeDialog}>{finished ? t.close : t.cancel}</Button>
            <Button variant="primary" onClick={run} disabled={running || list.state !== "ready" || count === 0} aria-busy={running || undefined}>
              {running ? <Spinner /> : <IconUpload />}
              {fmt(t.allSubmit, { count: nf.format(count) })}
            </Button>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={monthId} className="text-[13px] font-medium">
            {t.allMonth}
          </label>
          <select
            id={monthId}
            value={month}
            onChange={(e) => pickMonth(e.target.value)}
            disabled={running}
            className="h-8 min-w-40 rounded-lg border border-line-strong bg-surface px-2 text-[13px] text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
          >
            {months.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-subdued">{t.allHint}</p>

        <section className="flex flex-col">
          <div className="mb-1.5 flex items-center gap-3">
            <h3 className="text-[13px] font-medium">{t.allStores}</h3>
            {eligibleIds.length > 1 ? (
              <>
                <button
                  type="button"
                  className="text-xs font-medium text-accent hover:underline disabled:opacity-50"
                  disabled={running}
                  onClick={() => setSelected(new Set(eligibleIds))}
                >
                  {t.allSelectAll}
                </button>
                <button
                  type="button"
                  className="text-xs font-medium text-accent hover:underline disabled:opacity-50"
                  disabled={running}
                  onClick={() => setSelected(new Set())}
                >
                  {t.allSelectNone}
                </button>
              </>
            ) : null}
          </div>

          {list.state === "loading" || list.state === "idle" ? (
            <p className="flex items-center gap-2 py-2 text-[13px] text-subdued" aria-live="polite">
              <Spinner />
              {t.allLoading}
            </p>
          ) : list.state === "error" ? (
            <Banner tone="critical" title={list.message} />
          ) : !stores.length ? (
            <p className="py-2 text-[13px] text-subdued">{t.allNoStores}</p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-line">
              {groups.map((g, gi) => {
                const ids = g.items.filter((s) => s.eligible).map((s) => s.id);
                const picked = ids.filter((id) => selected.has(id)).length;
                const name = g.email ?? t.allAdminUnknown;
                const headerId = `${groupId}-${gi}`;
                return (
                  <section
                    key={g.email?.toLowerCase() ?? ""}
                    aria-labelledby={headed ? headerId : undefined}
                    className={gi ? "border-t border-line" : undefined}
                  >
                    {headed ? (
                      <div className="flex items-center gap-2.5 border-b border-line bg-surface-muted px-3 py-2">
                        <label className={`flex min-w-0 items-center gap-2.5 ${ids.length && !running ? "cursor-pointer" : ""}`}>
                          <input
                            type="checkbox"
                            className="size-4 shrink-0 accent-primary"
                            checked={ids.length > 0 && picked === ids.length}
                            ref={(el) => {
                              if (el) el.indeterminate = picked > 0 && picked < ids.length;
                            }}
                            disabled={!ids.length || running}
                            onChange={() => toggleGroup(ids, picked < ids.length)}
                            aria-label={g.email ? fmt(t.allGroupSelect, { email: g.email }) : t.allGroupSelectNoEmail}
                          />
                          <IconMail />
                          <span
                            id={headerId}
                            title={g.email ?? undefined}
                            className={`truncate text-[13px] font-semibold ${g.email ? "text-ink" : "text-subdued"}`}
                          >
                            {name}
                          </span>
                        </label>
                        <span className="ml-auto shrink-0 text-xs text-subdued tnum">
                          {g.items.length === 1 ? t.allGroupCountOne : fmt(t.allGroupCount, { count: nf.format(g.items.length) })}
                        </span>
                      </div>
                    ) : null}
                    <ul className="divide-y divide-line">{g.items.map(storeItem)}</ul>
                  </section>
                );
              })}
            </div>
          )}
        </section>

        {failure ? <Banner tone="critical" title={failure} /> : null}
      </ExportModal>
    </>
  );
}

/**
 * The "Export all stores" trigger: icon-only on phones (the label stays for screen readers and as the tooltip),
 * so a page header's actions fit one row. Render it `disabled` as the Suspense fallback while the dialog's data loads.
 * Inside a SheetsMenu it is a text item of that menu on phones instead (the button hides there).
 */
export function AllStoresButton({ label, onClick, disabled }: { label: string; onClick?: () => void; disabled?: boolean }) {
  const inMenu = useSheetsMenuItem("all", label, onClick, Boolean(disabled));
  return (
    <Button onClick={onClick} disabled={disabled} title={label} className={cx(iconOnlyBelowSm, inMenu && hiddenInSheetsMenu)}>
      <IconStores />
      <span className={labelBelowSm}>{label}</span>
    </Button>
  );
}

function RowProgress({ row, labels: t, nf }: { row: RowState | undefined; labels: AllStoresLabels; nf: Intl.NumberFormat }) {
  if (!row) return null;
  switch (row.kind) {
    case "waiting":
      return <span className="text-subdued">{t.allWaiting}</span>;
    case "reading":
    case "writing":
      return (
        <span className="flex items-center gap-1.5 text-subdued tnum" aria-live="polite">
          <Spinner />
          {fmt(row.kind === "reading" ? t.allReading : t.allWriting, { count: nf.format(row.rows) })}
        </span>
      );
    case "done":
      return (
        <span className="text-[#014b40] tnum">
          ✓ {fmt(t.allDone, { appended: nf.format(row.appended), updated: nf.format(row.updated), unchanged: nf.format(row.unchanged) })}{" "}
          <a href={row.url} target="_blank" rel="noopener noreferrer" className="font-medium text-accent hover:underline">
            {t.allOpenTab} ↗
          </a>
        </span>
      );
    case "error":
      return <span className="max-w-80 text-[#8e0b21]">✗ {row.message}</span>;
    case "cancelled":
      return <span className="text-subdued">{t.allCancelled}</span>;
  }
}

/** Envelope glyph (admin email group). */
function IconMail() {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden className="shrink-0 text-subdued">
      <rect x="2.75" y="4.75" width="14.5" height="10.5" rx="1.75" />
      <path d="m3.5 6 6.5 5 6.5-5" />
    </svg>
  );
}

/** Stack of sheets glyph. */
function IconStores() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden className="shrink-0">
      <rect x="5.5" y="5.5" width="11" height="11.5" rx="1.5" />
      <path d="M3.5 13.5V4.5A1.5 1.5 0 0 1 5 3h8.5M5.5 9.5h11M9.5 9.5V17" />
    </svg>
  );
}
