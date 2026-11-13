"use client";

import { useRef, useState } from "react";

export type HoverPoint = {
  rows: { title: string; value: string; color: string; dashed: boolean }[];
  /** Vertical position of the primary series point, in % from the top. */
  yPct: number;
};

/** Transparent overlay that shows a crosshair + tooltip for the nearest x index. */
export function ChartHover({ points }: { points: HoverPoint[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [idx, setIdx] = useState<number | null>(null);
  const n = points.length;

  function onMove(e: React.PointerEvent<HTMLDivElement>) {
    const el = ref.current;
    if (!el || n === 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    setIdx(n === 1 ? 0 : Math.round(ratio * (n - 1)));
  }

  const leftPct = idx == null ? 0 : n === 1 ? 50 : (idx / (n - 1)) * 100;
  const point = idx == null ? null : points[idx];

  return (
    <div
      ref={ref}
      className="absolute inset-0"
      onPointerMove={onMove}
      onPointerLeave={() => setIdx(null)}
    >
      {point ? (
        <>
          <div className="pointer-events-none absolute inset-y-0 w-px bg-line-strong" style={{ left: `${leftPct}%` }} />
          <div
            className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-chart-1 shadow"
            style={{ left: `${leftPct}%`, top: `${point.yPct}%` }}
          />
          <div
            role="tooltip"
            className="pointer-events-none absolute top-0 z-10 min-w-40 rounded-lg bg-surface px-3 py-2 text-xs shadow-[var(--shadow-popover)]"
            style={{
              left: `${leftPct}%`,
              transform: leftPct > 60 ? "translateX(calc(-100% - 12px))" : "translateX(12px)",
            }}
          >
            {point.rows.map((r, i) => (
              <div key={i} className="flex items-center justify-between gap-4 py-0.5">
                <span className="inline-flex items-center gap-1.5 text-subdued">
                  <svg width="12" height="4" aria-hidden>
                    <line x1="0" x2="12" y1="2" y2="2" stroke={r.color} strokeWidth="2" strokeDasharray={r.dashed ? "3 2" : undefined} />
                  </svg>
                  {r.title}
                </span>
                <span className="font-semibold text-ink tnum">{r.value}</span>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
