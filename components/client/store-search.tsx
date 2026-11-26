"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { IconSearch, IconX } from "@/components/ui/icons";
import { groupByAdmin, hasAdminEmails } from "@/lib/admin-groups";
import { storeIdFromPath } from "./app-nav";
import { useUrlState } from "./url-state";

/**
 * Top-bar store search (user's request, 2026-11-26), replacing the store switcher: type part of a store's name,
 * domain, login email or PayPal email to filter; ↑/↓ + Enter or a click opens it. Empty → every store, grouped by
 * the owner's login email. Opening another store keeps the section (orders → orders, PayPal account → PayPal
 * account). "/" or Ctrl/⌘+K focuses it. While on a store, its name shows in the box.
 */

export type SearchStore = { id: string; name: string; domain: string; loginEmail: string | null; paypalEmail: string | null };

export type StoreSearchLabels = { placeholder: string; label: string; noResults: string; noEmail: string; current: string; clear: string };

/** Sections a store switch keeps; anything deeper (an order, a payout, a product) falls back to its list. */
const SECTIONS = ["orders", "analytics", "payouts/transactions", "payouts", "paypal/account", "paypal"];

function sectionOf(pathname: string): string {
  const rest = pathname.replace(/^\/[a-z]{2}\/s\/[^/]+\/?/, "");
  if (rest.startsWith("products")) return "orders";
  return SECTIONS.find((s) => rest === s || rest.startsWith(s + "/")) ?? "orders";
}

/** Lowercase, without Vietnamese / Latin accents: "Cửa" matches "cua". */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase();

export function StoreSearch({ lang, stores, labels }: { lang: string; stores: SearchStore[]; labels: StoreSearchLabels }) {
  const pathname = usePathname();
  const { navigate } = useUrlState();
  const currentId = storeIdFromPath(pathname);
  const current = stores.find((s) => s.id === currentId) ?? null;
  const section = sectionOf(pathname);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const words = fold(query).split(/\s+/).filter(Boolean);
  const matches = words.length
    ? stores.filter((s) => {
        const hay = fold([s.name, s.domain, s.loginEmail ?? "", s.paypalEmail ?? ""].join(" "));
        return words.every((w) => hay.includes(w));
      })
    : stores;
  const groups = groupByAdmin(matches, (s) => s.loginEmail);
  const headed = hasAdminEmails(groups);
  const flat = groups.flatMap((g) => g.items);
  const active = Math.min(cursor, Math.max(0, flat.length - 1));
  const hrefOf = (s: SearchStore) => `/${lang}/s/${s.id}/${section}`;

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
        className={`flex h-8 items-center gap-2 rounded-lg px-2.5 transition-colors ${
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
          className={`h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none [&::-webkit-search-cancel-button]:hidden ${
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
            className="grid size-5 shrink-0 place-items-center rounded text-subdued hover:bg-black/5"
          >
            <IconX size={13} />
          </button>
        ) : (
          <kbd className={`hidden shrink-0 rounded border px-1 text-[11px] leading-4 sm:block ${open ? "border-line text-faint" : "border-white/20 text-nav-ink"}`}>/</kbd>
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
