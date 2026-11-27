"use client";

import { Popover, radioGroupKeys } from "@/components/client/filters";
import { useUrlState } from "@/components/client/url-state";
import { IconArrowDown, IconArrowUp, IconCheck, IconSort } from "@/components/ui/icons";

export type SortFieldOption = {
  value: string;
  label: string;
  /** Direction labels for this field, e.g. "Oldest to newest" / "Newest to oldest". */
  asc: string;
  desc: string;
  /** Direction applied when the field is picked. */
  defaultDir: "asc" | "desc";
};

/**
 * Shopify admin sort popover: "Sort by" radio group of fields + a radio group of the two directions (arrow keys move
 * within a group). Writes `?sort=<field>&dir=asc|desc` (pagination cursors are reset by useUrlState), replacing the
 * history entry: a re-sort isn't worth a Back step.
 */
export function OrderSortMenu({
  label,
  dirLabel,
  fields,
  value,
  dir: committedDir,
}: {
  label: string;
  /** Accessible name of the direction group ("Chiều sắp xếp"). */
  dirLabel?: string;
  fields: SortFieldOption[];
  value: string;
  dir: "asc" | "desc";
}) {
  const { setParams, pendingSearch } = useUrlState();
  // Optimistic: while a sort change loads, show (and build the next change on) the in-flight sort/dir —
  // otherwise flipping the direction right after picking a field would send the old field back.
  const pendingField = fields.find((f) => f.value === pendingSearch?.get("sort"));
  const pendingDir = pendingSearch?.get("dir");
  const current = pendingField ?? fields.find((f) => f.value === value) ?? fields[0];
  const dir = pendingDir === "asc" || pendingDir === "desc" ? pendingDir : committedDir;

  return (
    <Popover
      align="end"
      width={240}
      trigger={({ open, toggle, id }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={id}
          aria-label={`${label}: ${current.label}, ${dir === "asc" ? current.asc : current.desc}`}
          title={label}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-surface px-2.5 text-xs font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent"
        >
          <IconSort size={14} />
          <span className="hidden sm:inline">{current.label}</span>
        </button>
      )}
    >
      {(close) => (
        <div className="flex flex-col">
          <div className="flex flex-col" role="radiogroup" aria-label={label} onKeyDown={radioGroupKeys}>
            <p aria-hidden className="px-2 pt-1 pb-1.5 text-xs font-medium text-subdued">
              {label}
            </p>
            {fields.map((f) => (
              <button
                key={f.value}
                type="button"
                role="radio"
                aria-checked={f.value === current.value}
                onClick={() => {
                  if (f.value !== current.value) setParams({ sort: f.value, dir: f.defaultDir }, { replace: true });
                  close();
                }}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover"
              >
                <span
                  className={`grid size-4 shrink-0 place-items-center rounded-full border ${
                    f.value === current.value ? "border-[5px] border-primary" : "border-input-border"
                  }`}
                />
                {f.label}
              </button>
            ))}
          </div>
          <div
            className="mt-1 flex flex-col gap-0.5 border-t border-line pt-1"
            role="radiogroup"
            aria-label={dirLabel ?? label}
            onKeyDown={radioGroupKeys}
          >
            {(["asc", "desc"] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={dir === d}
                onClick={() => {
                  if (d !== dir) setParams({ sort: current.value, dir: d }, { replace: true });
                  close();
                }}
                className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover ${
                  dir === d ? "bg-surface-selected font-semibold" : ""
                }`}
              >
                {d === "asc" ? <IconArrowUp size={14} /> : <IconArrowDown size={14} />}
                <span className="flex-1">{d === "asc" ? current.asc : current.desc}</span>
                {dir === d ? <IconCheck size={14} /> : null}
              </button>
            ))}
          </div>
        </div>
      )}
    </Popover>
  );
}
