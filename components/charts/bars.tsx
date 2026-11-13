import { niceTicks } from "./scale";

/**
 * Horizontal bar list ("Total sales by product", "Sessions by device type" …), pure HTML/CSS.
 * Comparison values, when given, render as a thin lighter bar under the main bar.
 */
export function BarList({
  rows,
  formatValue,
  emptyLabel,
}: {
  rows: { label: string; value: number; comparison?: number | null; href?: string }[];
  formatValue: (n: number) => string;
  emptyLabel: string;
}) {
  if (!rows.length) return <p className="py-10 text-center text-subdued">{emptyLabel}</p>;
  const max = Math.max(...niceTicks(rows.flatMap((r) => [r.value, r.comparison ?? 0]), 3));
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r, i) => (
        <li key={`${r.label}-${i}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
          <span className="truncate text-ink" title={r.label}>
            {r.label}
          </span>
          <span className="text-right font-medium text-ink tnum">{formatValue(r.value)}</span>
          <div className="col-span-2 flex flex-col gap-0.5">
            <div className="h-2 rounded-sm bg-chart-1" style={{ width: `${Math.max(0.5, (Math.max(0, r.value) / (max || 1)) * 100)}%` }} />
            {r.comparison != null ? (
              <div className="h-1 rounded-sm bg-chart-1-soft" style={{ width: `${Math.max(0.5, (Math.max(0, r.comparison) / (max || 1)) * 100)}%` }} />
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Tiny sparkline for KPI tiles (current solid, comparison dashed). */
export function Sparkline({
  values,
  comparison,
  width = 120,
  height = 36,
}: {
  values: number[];
  comparison?: number[];
  width?: number;
  height?: number;
}) {
  const all = [...values, ...(comparison ?? [])].filter(Number.isFinite);
  const max = Math.max(1e-9, ...all);
  const min = Math.min(0, ...all);
  const path = (vals: number[]) => {
    if (vals.length < 2) return "";
    return (
      "M" +
      vals
        .map((v, i) => `${((i / (vals.length - 1)) * width).toFixed(1)},${(height - 2 - ((v - min) / (max - min || 1)) * (height - 4)).toFixed(1)}`)
        .join("L")
    );
  };
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden className="overflow-visible">
      {comparison?.length ? (
        <path d={path(comparison)} fill="none" stroke="var(--color-chart-1-soft)" strokeWidth={1.5} strokeDasharray="3 3" />
      ) : null}
      <path d={path(values)} fill="none" stroke="var(--color-chart-1)" strokeWidth={1.75} strokeLinejoin="round" />
    </svg>
  );
}

/** "▲ 12%" / "▼ 3%" pill like Shopify's KPI comparison indicator. */
export function Delta({ change, label, invert = false }: { change: number | null; label: string; invert?: boolean }) {
  if (change == null) return <span className="text-xs text-faint">—</span>;
  const up = change > 0;
  const flat = Math.abs(change) < 0.0005;
  const good = flat ? null : invert ? !up : up;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-xs font-medium tnum ${
        good == null ? "text-subdued" : good ? "text-positive" : "text-negative"
      }`}
    >
      {flat ? null : (
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d={up ? "M5 1.5 9 7.5H1Z" : "M5 8.5 1 2.5h8Z"} fill="currentColor" />
        </svg>
      )}
      {label}
    </span>
  );
}
