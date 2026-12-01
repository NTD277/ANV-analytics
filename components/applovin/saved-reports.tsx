"use client";

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Popover } from "@/components/client/filters";
import { useUrlState } from "@/components/client/url-state";
import { IconCheck, IconChevronDown, IconX } from "@/components/ui/icons";
import { buttonClass, cx, iconOnlyBelowSm, labelBelowSm } from "@/components/ui/primitives";
import { fmt } from "@/lib/i18n/config";

/**
 * "Save report" and "Saved reports" on the AppLovin report (user's decision 4, 2026-11-30): named views kept in THIS
 * browser, per store — `localStorage["anv:applovin:reports:<storeId>"]` = `[{ id, name, search, savedAt }]`, newest
 * first. Filters name one account's campaigns, so another store never lists them; there is no server copy (Vercel
 * can't write files), so other people and devices don't see them — the save popover says so.
 *
 * A saved report is the page's query string minus the page number (`p`): the URL is the report's whole state
 * (lib/applovin/params.ts), so opening one is a navigation to `<path>?<search>` (a history entry, Back returns). A
 * preset such as "Today" stays relative, like AppLovin's saved reports. Saving under an existing name (case and
 * spaces ignored) replaces that report, and says so before the click.
 *
 * Read through useSyncExternalStore with a `null` server snapshot (the app-nav "last store" pattern): the server and
 * the first client render show no list and no count, so nothing mismatches on hydration; same-tab writes fire a
 * window event, other tabs the `storage` event. Every storage access is in try/catch (private windows, blocked
 * storage): reading then shows nothing, saving says it couldn't.
 */

export type SavedReportsLabels = {
  saveReport: string;
  savedReports: string;
  reportName: string;
  reportNamePlaceholder: string;
  saveReportHint: string;
  saveReportDone: string;
  saveReportReplace: string;
  saveReportFailed: string;
  noSavedReports: string;
  openReport: string;
  /** "Delete “{name}”" */
  deleteReport: string;
  currentReport: string;
  save: string;
  cancel: string;
};

type SavedReport = { id: string; name: string; search: string; savedAt: number };

const EVENT = "anv:applovin:reports";
const MAX_REPORTS = 50;
const MAX_NAME = 80;
const MAX_SEARCH = 4000;

const storageKey = (storeId: string) => `anv:applovin:reports:${storeId}`;

function readRaw(storeId: string): string | null {
  try {
    return window.localStorage.getItem(storageKey(storeId)) ?? "";
  } catch {
    return null; // storage blocked: behave as if nothing were saved
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

/** The stored list, keeping only well-formed entries (the value may be stale, edited by hand, or from an old version). */
function parse(raw: string | null): SavedReport[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (r): r is SavedReport =>
          typeof r === "object" &&
          r !== null &&
          typeof r.id === "string" &&
          typeof r.name === "string" &&
          r.name.length > 0 &&
          typeof r.search === "string" &&
          r.search.length <= MAX_SEARCH &&
          typeof r.savedAt === "number",
      )
      .slice(0, MAX_REPORTS);
  } catch {
    return [];
  }
}

function write(storeId: string, list: SavedReport[]): boolean {
  try {
    window.localStorage.setItem(storageKey(storeId), JSON.stringify(list));
    window.dispatchEvent(new Event(EVENT));
    return true;
  } catch {
    return false;
  }
}

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** A query string without the page number, its pairs sorted: two URLs of the same report compare equal. */
function normalized(search: string): string {
  const p = new URLSearchParams(search);
  p.delete("p");
  return [...p]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("&");
}

/**
 * The stored entry for a save (called from the Save form's submit, never during render): a new id, or the id of
 * the report it replaces (same name). No crypto.randomUUID: it is missing on a plain-HTTP VPS (not a secure context).
 */
function savedEntry(name: string, search: string, replaces: SavedReport | undefined): SavedReport {
  const now = Date.now();
  return { id: replaces?.id ?? `${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`, name, search, savedAt: now };
}

/** The report's query string as saved: without `?` and `p`, commas kept readable (params.ts writes them literally). */
function reportSearch(url: URL): string {
  const p = new URLSearchParams(url.search);
  p.delete("p");
  return p.toString().replace(/%2C/gi, ",");
}

export function SavedReports({ storeId, path, labels }: { storeId: string; path: string; labels: SavedReportsLabels }) {
  const { navigate, currentUrl } = useUrlState();
  const raw = useSyncExternalStore(subscribe, () => readRaw(storeId), () => null);
  const reports = useMemo(() => parse(raw), [raw]);
  const [status, setStatus] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function flash(text: string) {
    setStatus(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus(null), 2500);
  }

  /** Save the report on screen (the in-flight URL if a change is loading) as `name`; false when storage refused. */
  function save(name: string): boolean {
    const clean = name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
    if (!clean) return false;
    const existing = reports.find((r) => sameName(r.name, clean));
    const entry = savedEntry(clean, reportSearch(currentUrl()).slice(0, MAX_SEARCH), existing);
    const next = [entry, ...reports.filter((r) => r !== existing)].slice(0, MAX_REPORTS);
    if (!write(storeId, next)) return false;
    flash(labels.saveReportDone);
    return true;
  }

  function remove(id: string) {
    write(
      storeId,
      reports.filter((r) => r.id !== id),
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Popover
        width={320}
        label={labels.saveReport}
        trigger={({ open, toggle, id }) => (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-controls={id}
            title={labels.saveReport}
            className={cx(buttonClass("secondary"), iconOnlyBelowSm)}
          >
            <IconBookmark />
            <span className={labelBelowSm}>{labels.saveReport}</span>
          </button>
        )}
      >
        {(close) => (
          <SaveForm
            labels={labels}
            reports={reports}
            onSave={(name) => {
              const ok = save(name);
              if (ok) close();
              return ok;
            }}
            onCancel={close}
          />
        )}
      </Popover>

      <Popover
        width={320}
        label={labels.savedReports}
        trigger={({ open, toggle, id }) => (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-controls={id}
            title={labels.savedReports}
            className={buttonClass("tertiary")}
          >
            {labels.savedReports}
            {/* the count exists only after hydration (server snapshot null): never rendered on the server */}
            {raw != null && reports.length ? <span className="text-subdued tnum">({reports.length})</span> : null}
            <IconChevronDown size={14} />
          </button>
        )}
      >
        {(close) =>
          reports.length ? (
            <SavedList
              reports={reports}
              current={normalized(currentUrl().search)}
              labels={labels}
              onOpen={(r) => {
                close();
                navigate(r.search ? `${path}?${r.search}` : path);
              }}
              onDelete={(r) => {
                // the last one: the list becomes "no saved reports" — close, which hands the focus back to the trigger
                if (reports.length === 1) close();
                remove(r.id);
              }}
            />
          ) : (
            <p className="px-2 py-2 text-[13px] text-subdued">{labels.noSavedReports}</p>
          )
        }
      </Popover>

      {/* "Report saved": announced, then gone */}
      <span aria-live="polite" className="text-xs text-subdued">
        {status ? (
          <span className="inline-flex items-center gap-1">
            <IconCheck size={14} />
            {status}
          </span>
        ) : null}
      </span>
    </div>
  );
}

function SaveForm({
  labels,
  reports,
  onSave,
  onCancel,
}: {
  labels: SavedReportsLabels;
  reports: SavedReport[];
  /** False when the browser refused to store it. */
  onSave: (name: string) => boolean;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [failed, setFailed] = useState(false);
  const inputId = useId();
  const hintId = useId();
  const replaces = name.trim() !== "" && reports.some((r) => sameName(r.name, name));
  return (
    <form
      className="flex flex-col gap-2 p-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        // on success the popover closes (this form unmounts); a refusal keeps it open and says why
        if (name.trim() && !onSave(name)) setFailed(true);
      }}
    >
      <label htmlFor={inputId} className="text-xs font-medium text-ink">
        {labels.reportName}
      </label>
      <input
        id={inputId}
        // the popover opened from a click on "Save report": typing the name is the only thing to do there
        autoFocus
        value={name}
        maxLength={MAX_NAME}
        placeholder={labels.reportNamePlaceholder}
        aria-describedby={hintId}
        onChange={(e) => {
          setName(e.target.value);
          setFailed(false);
        }}
        className="h-8 w-full rounded-lg border border-input-border bg-surface px-2.5 text-[13px] outline-none placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/20 pointer-coarse:h-10"
      />
      <p id={hintId} className="text-xs text-subdued">
        {replaces ? <span className="mb-1 block font-medium text-ink">{labels.saveReportReplace}</span> : null}
        {labels.saveReportHint}
      </p>
      {failed ? (
        <p role="alert" className="text-xs text-negative">
          {labels.saveReportFailed}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={cx(buttonClass("secondary", "sm"), "pointer-coarse:h-10")}>
          {labels.cancel}
        </button>
        <button type="submit" disabled={!name.trim()} className={cx(buttonClass("primary", "sm"), "pointer-coarse:h-10")}>
          {labels.save}
        </button>
      </div>
    </form>
  );
}

function SavedList({
  reports,
  current,
  labels,
  onOpen,
  onDelete,
}: {
  reports: SavedReport[];
  /** The page's own report (normalized query string): marked "Viewing". */
  current: string;
  labels: SavedReportsLabels;
  onOpen: (r: SavedReport) => void;
  onDelete: (r: SavedReport) => void;
}) {
  return (
    <ul className="flex flex-col">
      {reports.map((r) => {
        const viewing = normalized(r.search) === current;
        return (
          <li key={r.id} className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onOpen(r)}
              aria-current={viewing ? "page" : undefined}
              title={`${labels.openReport}: ${r.name}`}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover pointer-coarse:min-h-11"
            >
              <span className={cx("truncate", viewing && "font-semibold")}>{r.name}</span>
              {viewing ? <span className="shrink-0 text-xs text-subdued">{labels.currentReport}</span> : null}
            </button>
            <button
              type="button"
              onClick={(e) => {
                // this row goes away with its focused × button: move the focus to the next (or previous) row's × first
                const li = e.currentTarget.closest("li");
                const sibling = li?.nextElementSibling ?? li?.previousElementSibling;
                if (sibling?.lastElementChild instanceof HTMLElement) sibling.lastElementChild.focus();
                onDelete(r);
              }}
              aria-label={fmt(labels.deleteReport, { name: r.name })}
              title={fmt(labels.deleteReport, { name: r.name })}
              className="grid size-7 shrink-0 place-items-center rounded-lg text-subdued hover:bg-surface-hover hover:text-ink pointer-coarse:size-10"
            >
              <IconX size={14} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** A bookmark (the app's icon set has none; same 20×20 grid and stroke as components/ui/icons.tsx). */
function IconBookmark() {
  return (
    <svg width={16} height={16} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5.5 3.5h9v13L10 13l-4.5 3.5v-13Z" />
    </svg>
  );
}
