"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { useUrlState } from "@/components/client/url-state";
import { IconChevronRight, IconInfo } from "@/components/ui/icons";
import { InfoTip } from "@/components/ui/info-tip";
import { Badge, buttonClass, cx } from "@/components/ui/primitives";
import {
  activeFilterCount,
  appLovinSearch,
  DEFAULT_GRAN,
  DEFAULT_GROUP,
  DIM_KEYS,
  dimColumnLabel,
  DIMENSIONS,
  EMPTY_VALUE,
  FILTER_DIMS,
  HOURLY_LOOKBACK_DAYS,
  hourOptions,
  LOOKBACK_DAYS,
  parseAppLovinQuery,
  type AppLovinFilters,
  type AppLovinGranularity,
  type DimensionDef,
  type DimKey,
  type FilterDimKey,
  type FilterOp,
} from "@/lib/applovin/params";
import { addDays } from "@/lib/date-range";
import { fmt } from "@/lib/i18n/config";
import type { ApplovinFiltersMessages } from "@/lib/i18n/messages/applovin-filters";
import { shortId } from "./filter-labels";
import { ContainsInput, ValuePicker, type ValueOption, type ValuesState } from "./filter-values";

/**
 * The client island of the AppLovin report's "Customize filters" card (customize-filters.tsx renders it), a copy of
 * the card on AppLovin's Reporting page: a collapsible header with Clear and ▶ Run, then the grid
 * `Primary columns | Group by | Filter by` — one row per dimension a Report Key can serve (lib/applovin/params.ts
 * DIMENSIONS: Date range with day / week / month, Hour (UTC), Campaign, Creative set, Goal type, Day target, Audience
 * strategy, Target event, Country / Region), each with its Group-by checkbox, an operator (is / is not / contains where
 * AppLovin supports it) and its values; then one line naming AppLovin's rows that don't exist here.
 *
 * DRAFT until Run (user's decision 6, 2026-11-30, like AppLovin): ticking, operators and values only change local
 * state; ▶ Run writes the whole query once (appLovinSearch → one navigation → at most one AppLovin call), on top of the
 * URL being loaded (the toolbar's date / mode / columns apply at once and may still be in flight). Clear resets the
 * draft to the defaults (group by Date and Campaign, by day, no filters) without running. A "Not applied yet" note shows
 * while the draft differs from the report on screen. The card is collapsed on load and folds away again on Run (user's
 * request 2026-12-01); its header says how the report is grouped and how many filters apply.
 *
 * State lives at two levels:
 *  - FilterCard (this export) keeps what must survive a new report: whether the card is open, and the value lists
 *    already loaded (one values-route call per row, on its picker's first opening — never for rows nobody opens);
 *  - FilterDraft is keyed on the COMMITTED grouping + filters, so the draft starts over from the URL whenever they
 *    change (Run, Back / Forward, a saved report) — but not when only the toolbar's date, mode or columns change, which
 *    would throw away a half-made draft for nothing.
 *
 * Phones and the 240px sidebar: the grid is a container query (`@3xl` of the card, not the viewport); below it each row
 * stacks — name and Group-by checkbox on one line, the operator and values under them. Touch targets grow to ≥40px
 * (`pointer-coarse:`); text fields are 16px on touch screens (app/globals.css), so iOS doesn't zoom.
 */

/** What the report on screen uses (the server-parsed URL): the draft's starting point and its "modified" reference. */
export type CommittedFilters = { group: DimKey[]; gran: AppLovinGranularity; filters: AppLovinFilters };

/** Labels of the values already in the URL, formatted on the server (ids → names, countries localized). */
export type ValueLabels = Partial<Record<FilterDimKey, Record<string, string>>>;

/** One filter row of the draft. The "is / is not" picks and the "contains" texts are kept apart, so trying another
 * operator never loses what was chosen under the first one; Run sends the current operator's values only. */
type RowDraft = { op: FilterOp; picked: string[]; texts: string[] };
type Draft = { group: DimKey[]; gran: AppLovinGranularity; rows: Record<FilterDimKey, RowDraft> };

const HOURS: ValueOption[] = hourOptions();

/** The grid: one template for the head and every row, so the columns line up. Below `@3xl` a row is two lines. */
const ROW_COLS = "grid-cols-[minmax(0,1fr)_auto] @3xl:grid-cols-[13rem_7rem_minmax(0,1fr)]";

function draftOf(c: CommittedFilters): Draft {
  const rows = {} as Record<FilterDimKey, RowDraft>;
  for (const dim of FILTER_DIMS) {
    const f = c.filters[dim];
    rows[dim] = {
      op: f?.op ?? "is",
      picked: f && f.op !== "contains" ? [...f.values] : [],
      texts: f?.op === "contains" ? [...f.values] : [],
    };
  }
  return { group: [...c.group], gran: c.gran, rows };
}

function defaultDraft(): Draft {
  return draftOf({ group: [...DEFAULT_GROUP], gran: DEFAULT_GRAN, filters: {} });
}

/** The draft as URL state: grouped dimensions in DIMENSIONS order, rows without values dropped. */
function committedOf(d: Draft): CommittedFilters {
  const filters: AppLovinFilters = {};
  for (const dim of FILTER_DIMS) {
    const r = d.rows[dim];
    const values = r.op === "contains" ? r.texts : r.picked;
    if (values.length) filters[dim] = { op: r.op, values: dim === "hour" ? [...values].sort((a, b) => Number(a) - Number(b)) : values };
  }
  return { group: DIM_KEYS.filter((k) => d.group.includes(k)), gran: d.gran, filters };
}

/** A canonical text of grouping + filters (value order ignored): the draft's key and the "modified" test. */
function keyOf(c: CommittedFilters): string {
  return JSON.stringify([
    DIM_KEYS.filter((k) => c.group.includes(k)),
    c.gran,
    FILTER_DIMS.map((d) => {
      const f = c.filters[d];
      return f?.values.length ? [f.op, [...f.values].sort()] : 0;
    }),
  ]);
}

/** Validates the values route's JSON (`{ ok, values } | { ok: false, message }`). */
function parseValuesBody(body: unknown): { ok: true; values: ValueOption[] } | { ok: false; message: string } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { ok?: unknown; values?: unknown; message?: unknown };
  if (b.ok === false && typeof b.message === "string") return { ok: false, message: b.message };
  if (b.ok !== true || !Array.isArray(b.values)) return null;
  const values = b.values
    .filter((v): v is ValueOption => !!v && typeof v === "object" && typeof v.value === "string" && typeof v.label === "string")
    .slice(0, 5000);
  return { ok: true, values };
}

export function FilterCard({
  t,
  path,
  today,
  committed,
  labels,
  hiddenNote,
}: {
  t: ApplovinFiltersMessages;
  /** The report page's path ("/vi/s/sol/applovin"): Run navigates there, the values route is under it. */
  path: string;
  /** Today in UTC ("YYYY-MM-DD", from the server): parses the URL on Run and sets the values' window. */
  today: string;
  committed: CommittedFilters;
  labels: ValueLabels;
  /** One line naming AppLovin's rows a Report Key can't serve (formatted on the server). */
  hiddenNote: string;
}) {
  // collapsed on load, and again after ▶ Run (user's request 2026-12-01): the header still says how the report is
  // grouped and how many filters apply; the chevron opens it
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Partial<Record<FilterDimKey, ValuesState>>>({});
  const loading = useRef(new Set<FilterDimKey>());
  // ▶ Run pressed while it had the focus: the draft below remounts with the new report (its key) and the old button
  // goes with the focus — the new Run button takes it back. Holds the key of the report Run asked for.
  const refocusRunRef = useRef<string | null>(null);
  const bodyId = useId();

  /**
   * Load a row's options from the values route, once: AppLovin's whole window (today − LOOKBACK_DAYS … today), so one
   * cached list per row serves every date range of the report (fewer AppLovin calls than one list per range) and also
   * offers values that have no data in the dates on screen yet. A failed load is retried on the next opening.
   */
  function load(dim: FilterDimKey, force = false) {
    if (dim === "hour" || loading.current.has(dim)) return;
    if (!force && values[dim]?.status === "ok") return;
    loading.current.add(dim);
    setValues((v) => ({ ...v, [dim]: { status: "loading" } }));
    const url = `${path}/values?${new URLSearchParams({ dim, from: addDays(today, -LOOKBACK_DAYS), to: today })}`;
    void (async (): Promise<ValuesState> => {
      try {
        const res = await fetch(url, { cache: "no-store", headers: { Accept: "application/json" } });
        // an expired session: the proxy redirects to the login page (fetch follows it) or the route answers 401
        if (res.status === 401 || res.redirected) return { status: "error", message: t.sessionExpired, session: true };
        const body = parseValuesBody(await res.json().catch(() => null));
        if (!body) return { status: "error", message: t.valuesFailedGeneric };
        return body.ok ? { status: "ok", values: body.values } : { status: "error", message: fmt(t.valuesFailed, { message: body.message }) };
      } catch {
        return { status: "error", message: t.valuesFailedGeneric };
      }
    })().then((result) => {
      loading.current.delete(dim);
      setValues((v) => ({ ...v, [dim]: result }));
    });
  }

  // value → text of every loaded list (the picker's trigger names the picks with them)
  const loaded = useMemo(() => {
    const out: Partial<Record<FilterDimKey, Map<string, string>>> = {};
    for (const dim of FILTER_DIMS) {
      const s = values[dim];
      if (s?.status === "ok") out[dim] = new Map(s.values.map((o) => [o.value, o.label]));
    }
    return out;
  }, [values]);

  function labelOf(dim: FilterDimKey, value: string): string {
    const known = loaded[dim]?.get(value) ?? labels[dim]?.[value];
    if (known) return known;
    if (dim === "hour") return HOURS.find((h) => h.value === value)?.label ?? value;
    if (value === EMPTY_VALUE) return t.noneValue;
    return dim === "campaign" || dim === "creative_set" ? shortId(value) : value;
  }

  return (
    <section className="rounded-[var(--radius-card)] bg-surface shadow-[var(--shadow-card)]">
      <FilterDraft
        key={keyOf(committed)}
        t={t}
        path={path}
        today={today}
        committed={committed}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        onRun={() => setOpen(false)}
        bodyId={bodyId}
        values={values}
        load={load}
        labelOf={labelOf}
        hiddenNote={hiddenNote}
        refocusRunRef={refocusRunRef}
      />
    </section>
  );
}

function FilterDraft({
  t,
  path,
  today,
  committed,
  open,
  onToggle,
  onRun,
  bodyId,
  values,
  load,
  labelOf,
  hiddenNote,
  refocusRunRef,
}: {
  t: ApplovinFiltersMessages;
  path: string;
  today: string;
  committed: CommittedFilters;
  open: boolean;
  onToggle: () => void;
  /** ▶ Run was pressed: the card folds away (FilterCard). */
  onRun: () => void;
  bodyId: string;
  values: Partial<Record<FilterDimKey, ValuesState>>;
  load: (dim: FilterDimKey, force?: boolean) => void;
  labelOf: (dim: FilterDimKey, value: string) => string;
  hiddenNote: string;
  refocusRunRef: RefObject<string | null>;
}) {
  const { navigate, currentUrl } = useUrlState();
  const [draft, setDraft] = useState<Draft>(() => draftOf(committed));
  const uid = useId();
  const runRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const asked = refocusRunRef.current;
    if (asked == null) return;
    refocusRunRef.current = null;
    // only for the report Run asked for (a Run superseded by another change never fires later), and only when the
    // focus really went with the old button — the user may have moved on while the report loaded
    if (asked !== keyOf(committed)) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    runRef.current?.focus({ preventScroll: true });
  }, [refocusRunRef, committed]);

  const next = committedOf(draft);
  const modified = keyOf(next) !== keyOf(committed);
  const isDefault = keyOf(next) === keyOf(committedOf(defaultDraft()));

  const filtered = activeFilterCount(committed);
  const summary = committed.group.length
    ? fmt(t.groupedBy, { dims: committed.group.map((k) => dimColumnLabel(k, committed.gran)).join(", ") })
    : t.notGrouped;

  /**
   * ▶ Run: the URL the user is heading to (the toolbar may have a change in flight), with this draft's grouping and
   * filters — one navigation, back to page 1 (appLovinSearch). A custom range keeps the dates the user asked for, not
   * the ones AppLovin's limits clamped them to (appLovinSearch writes requestedFrom / requestedTo; the server clamps
   * again, and says so, if the new report still needs it).
   */
  function run(e: { currentTarget: HTMLButtonElement }) {
    const here = currentUrl();
    const base = parseAppLovinQuery(here.searchParams, today);
    const search = appLovinSearch(base, { group: next.group, gran: next.gran, filters: next.filters });
    // the draft remounts when the applied grouping / filters change: give the focus back to Run afterwards
    if (modified && document.activeElement === e.currentTarget) refocusRunRef.current = keyOf(next);
    // the same report again (Run without a change; compared in the canonical form): no second history entry
    navigate(search ? `${path}?${search}` : path, { replace: search === appLovinSearch(base) });
    onRun();
  }

  const setRow = (dim: FilterDimKey, patch: Partial<RowDraft>) =>
    setDraft((d) => ({ ...d, rows: { ...d.rows, [dim]: { ...d.rows[dim], ...patch } } }));
  const setGrouped = (dim: DimKey, on: boolean) =>
    setDraft((d) => ({ ...d, group: on ? DIM_KEYS.filter((k) => k === dim || d.group.includes(k)) : d.group.filter((k) => k !== dim) }));

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <h2 className="min-w-0 flex-[1_1_16rem] text-[13px] leading-5 font-semibold text-ink">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={onToggle}
            className="-mx-1.5 flex max-w-full items-center gap-1.5 rounded-lg px-1.5 py-1 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-10"
          >
            <IconChevronRight size={14} className={cx("shrink-0 text-subdued transition-transform", open && "rotate-90")} />
            <span className="shrink-0">{t.title}</span>
            {filtered ? <Badge tone="info">{fmt(t.activeFilters, { count: filtered })}</Badge> : null}
            {/* collapsed: what the report on screen is grouped by */}
            {open ? null : <span className="min-w-0 truncate font-normal text-subdued">{summary}</span>}
          </button>
        </h2>
        <p aria-live="polite" className="text-xs text-subdued">
          {modified ? t.pending : ""}
        </p>
        <div className="ml-auto flex items-center gap-2">
          {/* aria-disabled, not disabled: clicking Clear makes the draft default, and a button that turns `disabled`
              while it has the focus drops the focus to <body> */}
          <button
            type="button"
            onClick={() => !isDefault && setDraft(defaultDraft())}
            aria-disabled={isDefault || undefined}
            title={t.clearHint}
            className={cx(buttonClass("tertiary"), "pointer-coarse:h-10 pointer-coarse:px-4 aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent")}
          >
            {t.clear}
          </button>
          <button ref={runRef} type="button" onClick={run} title={t.runHint} className={cx(buttonClass("primary"), "pointer-coarse:h-10 pointer-coarse:px-4")}>
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
              <path d="M2 1.1v7.8L8.8 5z" fill="currentColor" />
            </svg>
            {t.run}
          </button>
        </div>
      </header>

      <div id={bodyId} hidden={!open} className="@container border-t border-line">
        {/* the grid's head, as on AppLovin; below @3xl every control carries the row's name itself */}
        <div className={cx("hidden gap-x-3 border-b border-line bg-surface-muted px-4 py-2 text-xs font-medium text-subdued @3xl:grid", ROW_COLS)}>
          <span>{t.primaryColumns}</span>
          <span className="flex items-center gap-1">
            {t.groupBy}
            <InfoTip label={t.groupBy}>{t.groupByHint}</InfoTip>
          </span>
          <span>{t.filterBy}</span>
        </div>
        <ul>
          {DIMENSIONS.map((def) => (
            <li key={def.key} className={cx("grid items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5", ROW_COLS)}>
              <div className="min-w-0">
                <span id={`${uid}-${def.key}`} className="font-medium text-ink">
                  {def.label}
                </span>
                {def.hint ? <span className="ml-1.5 text-xs text-subdued">{def.hint}</span> : null}
                {def.key === "hour" ? (
                  <span className="block text-xs text-subdued">{fmt(t.hourHint, { days: HOURLY_LOOKBACK_DAYS + 1 })}</span>
                ) : null}
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 justify-self-end text-[13px] text-subdued @3xl:justify-self-start pointer-coarse:min-h-10">
                <input
                  type="checkbox"
                  checked={draft.group.includes(def.key)}
                  onChange={(e) => setGrouped(def.key, e.target.checked)}
                  aria-label={fmt(t.groupByRow, { row: def.label })}
                  className="size-4 cursor-pointer accent-[var(--color-primary)] pointer-coarse:size-5"
                />
                <span aria-hidden className="@3xl:sr-only">
                  {t.groupBy}
                </span>
              </label>
              <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-2 @3xl:col-span-1">
                {def.key === "date" ? (
                  <>
                    <Segmented
                      label={t.granFor}
                      value={draft.gran}
                      onChange={(gran) => setDraft((d) => ({ ...d, gran }))}
                      // the dates' grouping only matters while the date is grouped
                      disabled={!draft.group.includes("date")}
                      options={(["day", "week", "month"] as const).map((g) => ({ value: g, label: t[`gran_${g}` as const] }))}
                    />
                    {draft.gran === "week" && draft.group.includes("date") ? <span className="text-xs text-subdued">{t.granHint}</span> : null}
                  </>
                ) : (
                  <FilterControls
                    def={def}
                    row={draft.rows[def.key as FilterDimKey]}
                    onRow={(patch) => setRow(def.key as FilterDimKey, patch)}
                    state={def.key === "hour" ? { status: "ok", values: HOURS } : values[def.key as FilterDimKey]}
                    load={load}
                    labelOf={labelOf}
                    t={t}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
        <p className="flex items-start gap-1.5 px-4 py-3 text-xs text-subdued">
          <IconInfo size={14} className="mt-px shrink-0" />
          <span>{hiddenNote}</span>
        </p>
      </div>
    </>
  );
}

/** A filter row's "Filter by" cell: the operator, then the value picker ("is" / "is not") or the texts ("contains"). */
function FilterControls({
  def,
  row,
  onRow,
  state,
  load,
  labelOf,
  t,
}: {
  def: DimensionDef;
  row: RowDraft;
  onRow: (patch: Partial<RowDraft>) => void;
  state: ValuesState | undefined;
  load: (dim: FilterDimKey, force?: boolean) => void;
  labelOf: (dim: FilterDimKey, value: string) => string;
  t: ApplovinFiltersMessages;
}) {
  const dim = def.key as FilterDimKey;
  return (
    <>
      {/* a slot as wide as the widest operator (is | is not | contains, ≈158px), so every row's values line up */}
      <div className="shrink-0 @3xl:min-w-44">
        <Segmented
          label={fmt(t.operatorFor, { row: def.label })}
          value={row.op}
          onChange={(op) => onRow({ op })}
          options={def.ops.map((op) => ({ value: op, label: t[`op_${op}` as const] }))}
        />
      </div>
      {row.op === "contains" ? (
        <ContainsInput rowLabel={def.label} values={row.texts} onChange={(texts) => onRow({ texts })} t={t} />
      ) : (
        <ValuePicker
          rowLabel={def.label}
          selected={row.picked}
          onChange={(picked) => onRow({ picked })}
          state={state}
          onOpen={() => load(dim)}
          onRetry={() => load(dim, true)}
          labelOf={(v) => labelOf(dim, v)}
          windowNote={def.values === "api" ? fmt(t.valuesWindow, { days: LOOKBACK_DAYS + 1 }) : null}
          missingNote={def.values === "api" ? fmt(t.notInWindow, { days: LOOKBACK_DAYS + 1 }) : null}
          emptyNote={fmt(t.noValues, { row: def.label, days: LOOKBACK_DAYS + 1 })}
          t={t}
        />
      )}
    </>
  );
}

/**
 * A segmented pick-one control (operator, date grouping), styled like the toolbar's Cohort | Real time. A real radio
 * group: one Tab stop (the checked option), ←/→/↑/↓ move AND pick (WAI-ARIA radio behaviour — harmless here: picking
 * only changes the draft), Home / End jump to the ends.
 */
function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  disabled = false,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  disabled?: boolean;
}) {
  function keys(e: ReactKeyboardEvent<HTMLDivElement>) {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step && e.key !== "Home" && e.key !== "End") return;
    const i = options.findIndex((o) => o.value === value);
    const n = options.length;
    const j = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : (i + step + n) % n;
    e.preventDefault();
    if (j === i) return;
    onChange(options[j].value);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[j]?.focus();
  }
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      onKeyDown={disabled ? undefined : keys}
      className={cx("inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg bg-surface-selected p-0.5 pointer-coarse:h-11", disabled && "opacity-50")}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={disabled}
            onClick={() => !on && onChange(o.value)}
            className={cx(
              "h-full rounded-md px-2.5 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:px-3",
              on ? "bg-surface text-ink shadow-[var(--shadow-button)]" : "text-subdued hover:text-ink",
              disabled && "pointer-events-none",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
