"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { IconSearch, IconX } from "@/components/ui/icons";
import { groupByAdmin, hasAdminEmails, type AdminGroup } from "@/lib/admin-groups";
import type { APPLOVIN_KEEP_KEYS } from "@/lib/applovin/params";
import { storeIdFromPath } from "./app-nav";
import { useUrlState } from "./url-state";

/**
 * Top-bar store search (user's request, 2026-11-26), replacing the store switcher: type part of a store's name,
 * domain, login email or PayPal email to filter; ↑/↓ + Enter or a click opens it. Empty → every store, grouped by
 * the owner's login email; with a query → one list, best match first (see `rankOf`), so Enter opens the obvious
 * store. Opening another store keeps the section (orders → orders, PayPal account → PayPal account) and the
 * section's store-independent filters (see KEEP). "/" or Ctrl/⌘+K focuses it. While on a store, its name shows
 * in the box.
 */

export type SearchStore = { id: string; name: string; domain: string; loginEmail: string | null; paypalEmail: string | null };

export type StoreSearchLabels = { placeholder: string; label: string; noResults: string; noEmail: string; current: string; clear: string };

/**
 * Sections a store switch keeps; anything deeper (an order, a payout, a product) falls back to its list. The AppLovin
 * report is kept too: on a store without a Report Key it shows its setup card (the menu item is hidden there).
 */
const SECTIONS = ["orders", "analytics", "applovin", "payouts/transactions", "payouts", "paypal/account", "paypal"];

/**
 * The AppLovin report's carried-over keys: dates, Cohort / Real time, attribution, grouping, columns, sort and rows
 * per page — never the filter values (campaign, creative set ids …), which name one AppLovin account's objects, nor the
 * page. It is APPLOVIN_KEEP_KEYS (lib/applovin/params.ts) written out rather than imported: this top bar is on every
 * page, and importing the value would bundle the report's params module (and its metric catalog and messages) into
 * it. `satisfies` keeps the two lists identical: tsc fails as soon as one changes without the other.
 */
const APPLOVIN_KEEP = ["range", "from", "to", "mode", "attr", "group", "gran", "cols", "sort", "dir", "rows"] as const satisfies typeof APPLOVIN_KEEP_KEYS;

/**
 * Query params a store switch carries over, per section: the date range, the view tab, status filters and sort —
 * values that mean the same in every store. Never cursors / page numbers (after, before, p, page), the search
 * text (q), tags, channels or ids (payout …), which belong to one store. (Order params as in ORDER_LIST_PARAMS,
 * lib/shopify/orders.ts, which is server-only.) An order / payout / product page carries its list's params in
 * `?back=` (components/orders/back-link.ts, components/payouts/params.ts): those are the ones carried over.
 */
const DATE_KEYS = ["range", "from", "to"];
const KEEP: Record<string, readonly string[]> = {
  orders: [...DATE_KEYS, "view", "payment", "fulfillment", "status", "delivery", "return", "risk", "sort", "dir"],
  analytics: [...DATE_KEYS, "compare", "granularity"],
  applovin: APPLOVIN_KEEP,
  payouts: [...DATE_KEYS, "status"],
  "payouts/transactions": [...DATE_KEYS, "type", "payout_status", "dir"],
  paypal: [...DATE_KEYS, "event"],
  "paypal/account": [...DATE_KEYS, "event"],
};

/**
 * Where a store switch from `url` goes, after "/<lang>/s/<other store>/": the same section ("orders?view=…").
 * A detail page goes to the list it was opened from, with that list's params from `back`: an order, or a product
 * (whose `back` is its order's), to Orders; a payout to Payouts or Order transactions (`back` = "<list>?<query>").
 * Outside a store page (home, connect: their params mean something else): Orders, without params.
 */
function switchPath(url: URL): string {
  if (!storeIdFromPath(url.pathname)) return "orders";
  const rest = url.pathname.replace(/^\/[a-z]{2}\/s\/[^/]+\/?/, "");
  const back = url.searchParams.get("back") ?? "";
  let section = SECTIONS.find((s) => rest === s || rest.startsWith(s + "/")) ?? "orders";
  let source = url.searchParams;
  if (/^(orders|products)\/[^/]+$/.test(rest)) {
    section = "orders";
    source = new URLSearchParams(back);
  } else if (/^payouts\/[^/]+$/.test(rest) && !SECTIONS.includes(rest)) {
    const q = back.indexOf("?");
    section = (q < 0 ? back : back.slice(0, q)) === "transactions" ? "payouts/transactions" : "payouts";
    source = new URLSearchParams(q < 0 ? "" : back.slice(q + 1));
  }
  const out = new URLSearchParams();
  for (const key of KEEP[section] ?? DATE_KEYS) for (const v of source.getAll(key)) out.append(key, v);
  const qs = out.toString();
  return qs ? `${section}?${qs}` : section;
}

/** Lowercase, without Vietnamese / Latin accents: "Cửa" matches "cua". */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase();

const MYSHOPIFY = /\.myshopify\.com$/i;
/** The part of an email before "@": every address ends in gmail.com, so the domain would match everything. */
const localPart = (email: string | null) => (email ? email.slice(0, Math.max(0, email.indexOf("@"))) || email : "");

/**
 * How well a store matches the (folded) query, lower is better, or null when some word is found nowhere:
 * 0 the name starts with the query, 1 a word of the name does, 2 the name holds every word, 3 the rest
 * (found in the domain without ".myshopify.com", or in the login / PayPal email before "@").
 */
function rankOf(s: SearchStore, query: string, words: string[]): number | null {
  const name = fold(s.name);
  const other = fold([s.domain.replace(MYSHOPIFY, ""), localPart(s.loginEmail), localPart(s.paypalEmail)].join(" "));
  if (!words.every((w) => name.includes(w) || other.includes(w))) return null;
  if (name.startsWith(query)) return 0;
  if (` ${name.replace(/[^\p{L}\p{N}]+/gu, " ")}`.includes(` ${query}`)) return 1;
  if (words.every((w) => name.includes(w))) return 2;
  return 3;
}

export function StoreSearch({ lang, stores, labels }: { lang: string; stores: SearchStore[]; labels: StoreSearchLabels }) {
  const pathname = usePathname();
  const { navigate, currentUrl } = useUrlState();
  const currentId = storeIdFromPath(pathname);
  const current = stores.find((s) => s.id === currentId) ?? null;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const words = fold(query).split(/\s+/).filter(Boolean);
  const q = words.join(" ");
  const groups: AdminGroup<SearchStore>[] = words.length
    ? [
        {
          email: null,
          // Array#sort is stable: equal ranks keep the configured store order
          items: stores
            .map((s) => ({ s, rank: rankOf(s, q, words) }))
            .filter((m): m is { s: SearchStore; rank: number } => m.rank != null)
            .sort((a, b) => a.rank - b.rank)
            .map((m) => m.s),
        },
      ]
    : groupByAdmin(stores, (s) => s.loginEmail);
  const headed = !words.length && hasAdminEmails(groups);
  const flat = groups.flatMap((g) => g.items);
  const active = Math.min(cursor, Math.max(0, flat.length - 1));
  // Read when the list is open (client only, after a focus or keystroke) or on Enter: the URL being loaded wins,
  // so a filter clicked just before the switch is carried over too.
  const hrefOf = (s: SearchStore) => `/${lang}/s/${s.id}/${switchPath(currentUrl())}`;

  // "/" or Ctrl/⌘+K focuses the box (not while typing elsewhere, nor while a modal — the phone menu, a dialog — is open)
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (typeof e.key !== "string") return; // autofill fires keydown without a key
      if (document.querySelector('[aria-modal="true"]')) return;
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.key === "/" && !typing) || (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // click / tap outside closes (and forgets the half-typed query, so the box shows the current store again)
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node)) return;
      setOpen(false);
      setQuery("");
      setCursor(0);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // keep the highlighted store in view while moving with the arrow keys
  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, listId]);

  /** Collapse the list and forget the query; `blur` after picking a store (the page changes), not on Escape. */
  function close(blur = true) {
    setOpen(false);
    setQuery("");
    setCursor(0);
    if (blur) input.current?.blur();
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return; // an IME (e.g. Vietnamese Telex) is still composing a character
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (!flat.length) return;
      setCursor((active + (e.key === "ArrowDown" ? 1 : flat.length - 1)) % flat.length);
    } else if (e.key === "Enter") {
      const s = flat[active];
      if (!open || !s) return;
      e.preventDefault();
      close();
      // like a click on the option's <Link>: the new page starts at the top
      navigate(hrefOf(s), { scroll: true });
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(false); // focus stays in the box (ARIA combobox pattern)
    }
  }

  return (
    <div
      ref={box}
      className="relative w-full max-w-xl"
      // focus left the search (Tab, or a click elsewhere that took focus): collapse it
      onBlur={(e) => {
        if (box.current?.contains(e.relatedTarget as Node | null)) return;
        // the window losing focus (Alt-Tab) leaves activeElement on the input: keep the half-typed query then
        requestAnimationFrame(() => {
          if (!box.current?.contains(document.activeElement)) close(false);
        });
      }}
    >
      <div
        // a click on the icon / store badge / padding focuses the input (instead of blurring it and collapsing the list)
        onMouseDown={(e) => {
          if (e.target === input.current || (e.target as HTMLElement).closest("button")) return;
          e.preventDefault();
          input.current?.focus();
        }}
        className={`flex h-8 items-center gap-2 rounded-lg px-2.5 transition-colors pointer-coarse:h-10 ${
          open ? "bg-white text-ink" : "bg-white/10 text-white hover:bg-white/15"
        }`}
      >
        {current && !open ? (
          <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded bg-[#36fba1] text-[11px] font-bold text-nav">
            {current.name.slice(0, 1).toUpperCase()}
          </span>
        ) : (
          <IconSearch size={15} className={`shrink-0 ${open ? "text-subdued" : "text-nav-ink"}`} />
        )}
        <input
          ref={input}
          type="search"
          role="combobox"
          aria-label={labels.label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && flat.length ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          value={query}
          placeholder={open || !current ? labels.placeholder : current.name}
          onChange={(e) => {
            setQuery(e.target.value);
            setCursor(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          // text-ellipsis: a long store name (the placeholder while it is shown) ends in "…" instead of a hard cut
          className={`h-full min-w-0 flex-1 bg-transparent text-[13px] text-ellipsis outline-none [&::-webkit-search-cancel-button]:hidden ${
            open ? "placeholder:text-faint" : current ? "font-medium placeholder:text-white" : "placeholder:text-nav-ink"
          }`}
        />
        {open && query ? (
          <button
            type="button"
            aria-label={labels.clear}
            // Safari / Firefox on macOS don't focus a clicked button: keep the focus in the box so it doesn't collapse
            onMouseDown={(e) => e.preventDefault()}
            title={labels.clear}
            onClick={() => {
              setQuery("");
              setCursor(0);
              input.current?.focus();
            }}
            className="grid size-5 shrink-0 place-items-center rounded text-subdued hover:bg-black/5 pointer-coarse:size-8"
          >
            <IconX size={13} />
          </button>
        ) : (
          <kbd className={`hidden shrink-0 rounded border px-1 text-[11px] leading-4 sm:block ${open ? "border-line text-subdued" : "border-white/20 text-nav-ink"}`}>/</kbd>
        )}
      </div>

      {open ? (
        <div
          id={listId}
          role="listbox"
          // a scrolling list with no tabbable options would otherwise become a Tab stop itself (Chrome 130+, Firefox)
          tabIndex={-1}
          aria-label={labels.label}
          // clicks in the list keep the focus in the box (so its blur handler doesn't collapse the list first)
          onMouseDown={(e) => e.preventDefault()}
          className="absolute top-[calc(100%+4px)] right-0 left-0 z-50 max-h-[min(70vh,520px)] min-w-[280px] overflow-y-auto rounded-xl bg-surface p-1.5 text-ink shadow-[var(--shadow-popover)] max-sm:fixed max-sm:top-[52px] max-sm:right-2 max-sm:left-2 max-sm:min-w-0"
        >
          {flat.length ? (
            groups.map((g) => (
              <div key={g.email?.toLowerCase() ?? ""} role="group" aria-label={headed ? (g.email ?? labels.noEmail) : undefined}>
                {headed ? (
                  <p aria-hidden className="truncate px-2 pt-2 pb-0.5 text-[11px] font-semibold text-subdued" title={g.email ?? undefined}>
                    {g.email ?? labels.noEmail}
                  </p>
                ) : null}
                {g.items.map((s) => {
                  const i = flat.indexOf(s);
                  return (
                    <Link
                      key={s.id}
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === active}
                      // options are reached with the arrow keys (aria-activedescendant), not Tab
                      tabIndex={-1}
                      href={hrefOf(s)}
                      onClick={() => close()}
                      onMouseMove={() => i !== active && setCursor(i)}
                      className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${i === active ? "bg-surface-selected" : ""}`}
                    >
                      <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-md bg-surface-muted text-[11px] font-bold text-subdued">
                        {s.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{s.name}</span>
                        <span className="block truncate text-xs text-subdued">{s.domain}</span>
                      </span>
                      {s.id === currentId ? <span className="shrink-0 text-[11px] font-medium text-subdued">{labels.current}</span> : null}
                    </Link>
                  );
                })}
              </div>
            ))
          ) : (
            <p className="px-2 py-3 text-center text-[13px] text-subdued">{labels.noResults}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
