"use client";

import { useId, useState } from "react";
import { Popover } from "@/components/client/filters";
import { useUrlState } from "@/components/client/url-state";
import { IconChevronDown, IconX } from "@/components/ui/icons";

/**
 * "Tagged with" filter pill: free-text tags written as repeated `?tag=` params (AND-ed, like the admin).
 * Labels come from the server (no i18n runtime on the client).
 */
export function TagFilter({
  selected,
  labels,
}: {
  selected: string[];
  labels: { title: string; placeholder: string; add: string; remove: string; clear: string };
}) {
  const { setParams, pendingSearch } = useUrlState();
  const [text, setText] = useState("");
  const inputId = useId();
  // Optimistic: tags of the URL that is still loading (`selected` only updates on commit), so the chips
  // update at once and a second add/remove builds on the first instead of replacing it.
  const shown = pendingSearch ? [...new Set(pendingSearch.getAll("tag").map((s) => s.trim()).filter(Boolean))] : selected;
  const active = shown.length > 0;

  function add() {
    const tag = text.trim();
    setText("");
    if (!tag || shown.some((s) => s.toLowerCase() === tag.toLowerCase())) return;
    setParams({ tag: [...shown, tag] });
  }

  return (
    <Popover
      width={260}
      label={labels.title}
      trigger={({ open, toggle, id }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={id}
          className={`inline-flex h-7 max-w-72 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-accent ${
            active
              ? "border-transparent bg-surface-selected text-ink ring-1 ring-line-strong"
              : "border-dashed border-line-strong text-subdued hover:bg-surface-hover"
          }`}
        >
          <span className="truncate">{active ? `${labels.title}: ${shown.join(", ")}` : labels.title}</span>
          <IconChevronDown size={14} className="shrink-0" />
        </button>
      )}
    >
      {(close) => (
        <div className="flex flex-col gap-2 p-1">
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <label className="sr-only" htmlFor={inputId}>
              {labels.title}
            </label>
            <input
              id={inputId}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={labels.placeholder}
              maxLength={80}
              autoComplete="off"
              className="h-8 min-w-0 flex-1 rounded-lg border border-input-border bg-surface px-2 text-[13px] outline-none placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/20"
            />
            <button
              type="submit"
              disabled={!text.trim()}
              className="h-8 rounded-lg bg-primary px-2.5 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-50"
            >
              {labels.add}
            </button>
          </form>
          {active ? (
            <ul className="flex flex-wrap gap-1">
              {shown.map((tag) => (
                <li key={tag}>
                  <span className="inline-flex items-center gap-1 rounded-lg bg-surface-selected py-0.5 pr-1 pl-2 text-xs text-ink">
                    {tag}
                    <button
                      type="button"
                      aria-label={labels.remove.replace("{tag}", tag)}
                      onClick={() => setParams({ tag: shown.filter((s) => s !== tag) })}
                      className="grid size-4 place-items-center rounded text-subdued hover:bg-black/10 hover:text-ink"
                    >
                      <IconX size={12} />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {active ? (
            <button
              type="button"
              onClick={() => {
                setParams({ tag: null });
                close();
              }}
              className="self-start border-t border-line pt-2 text-xs font-medium text-accent hover:underline"
            >
              {labels.clear}
            </button>
          ) : null}
        </div>
      )}
    </Popover>
  );
}
