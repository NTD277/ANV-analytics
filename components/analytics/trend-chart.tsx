import { ChartHover, type HoverPoint } from "@/components/charts/chart-hover";
import { niceTicks, pickLabelIndices } from "@/components/charts/scale";

/**
 * Server-rendered SVG line chart for analytics cards (Shopify Analytics look).
 * Unlike the shared LineChart it supports nulls (gaps), several coloured series, per-series tooltip titles
 * (comparison dates) and separate compact y-axis formatting. Only the hover overlay is client JS.
 */

export type TrendSeries = {
  label: string;
  values: (number | null)[];
  color: string;
  dashed?: boolean;
  area?: boolean;
  /** Tooltip heading per point (e.g. the matched comparison date); falls back to the series label. */
  pointTitles?: (string | null)[];
};

const W = 600;
const H = 200;

export function TrendChart({
  series,
  xLabels,
  formatTick,
  formatValue,
  ariaLabel,
  height = 220,
}: {
  series: TrendSeries[];
  xLabels: string[];
  formatTick: (n: number) => string;
  formatValue: (n: number | null) => string;
  ariaLabel: string;
  height?: number;
}) {
  const count = Math.max(1, xLabels.length, ...series.map((s) => s.values.length));
  const finite = series.flatMap((s) => s.values.filter((v): v is number => v != null && Number.isFinite(v)));
  const ticks = niceTicks(finite.length ? finite : [0]);
  const yMin = ticks[0];
  const yMax = ticks[ticks.length - 1];
  const x = (i: number) => (count === 1 ? W / 2 : (i / (count - 1)) * W);
  const y = (v: number) => H - ((v - yMin) / (yMax - yMin || 1)) * H;

  const drawn = series.map((s) => {
    const segments: string[][] = [];
    let cur: string[] = [];
    s.values.forEach((v, i) => {
      if (v == null || !Number.isFinite(v)) {
        if (cur.length) segments.push(cur);
        cur = [];
        return;
      }
      cur.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    });
    if (cur.length) segments.push(cur);
    const line = segments.map((pts) => (pts.length === 1 ? `M${pts[0]}l0.01,0` : `M${pts.join("L")}`)).join("");
    const area = s.area
      ? segments
          .filter((pts) => pts.length > 1)
          .map((pts) => `M${pts[0].split(",")[0]},${H}L${pts.join("L")}L${pts[pts.length - 1].split(",")[0]},${H}Z`)
          .join("")
      : "";
    return { s, line, area };
  });

  const primary = series[0];
  const hover: HoverPoint[] = Array.from({ length: count }, (_, i) => {
    const pv = primary?.values[i];
    return {
      rows: series
        .filter((s) => i < s.values.length)
        .map((s) => ({
          title: s.pointTitles?.[i] ?? s.label,
          value: formatValue(s.values[i] ?? null),
          color: s.color,
          dashed: Boolean(s.dashed),
        })),
      yPct: pv != null && Number.isFinite(pv) ? (y(pv) / H) * 100 : 50,
    };
  });

  const labelIdx = pickLabelIndices(xLabels.length);
  // phones: keep first, middle and last label only
  const keepOnPhone = new Set([labelIdx[0], labelIdx[Math.floor(labelIdx.length / 2)], labelIdx[labelIdx.length - 1]]);

  return (
    <figure className="m-0" role="group" aria-label={ariaLabel}>
      <div className="flex" style={{ height }}>
        <div className="relative w-14 shrink-0 text-[11px] text-subdued tnum" aria-hidden>
          {ticks.map((t) => (
            <span key={t} className="absolute right-2 -translate-y-1/2 whitespace-nowrap" style={{ top: `${(y(t) / H) * 100}%` }}>
              {formatTick(t)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
            {ticks.map((t) => (
              <line key={t} x1={0} x2={W} y1={y(t)} y2={y(t)} stroke="var(--color-chart-grid)" vectorEffect="non-scaling-stroke" />
            ))}
            {drawn.map((d, i) => (d.area ? <path key={`a${i}`} d={d.area} fill={d.s.color} opacity={0.08} /> : null))}
            {[...drawn].reverse().map((d, i) => (
              <path
                key={i}
                d={d.line}
                fill="none"
                stroke={d.s.color}
                strokeWidth={2}
                strokeDasharray={d.s.dashed ? "4 4" : undefined}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
          </svg>
          <ChartHover points={hover} />
        </div>
      </div>
      <div className="relative ml-14 h-5 text-[11px] text-subdued" aria-hidden>
        {labelIdx.map((i) => (
          <span
            key={i}
            className={keepOnPhone.has(i) ? "absolute top-1 whitespace-nowrap" : "absolute top-1 whitespace-nowrap max-sm:hidden"}
            style={{
              left: `${count === 1 ? 50 : (i / (count - 1)) * 100}%`,
              transform: count === 1 ? "translateX(-50%)" : i === 0 ? "none" : i === count - 1 ? "translateX(-100%)" : "translateX(-50%)",
            }}
          >
            {xLabels[i]}
          </span>
        ))}
      </div>
      <figcaption className="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-subdued">
        {series.map((s, i) => (
          <span key={`${s.label}-${i}`} className="inline-flex items-center gap-1.5">
            <svg width="16" height="4" aria-hidden>
              <line x1="0" x2="16" y1="2" y2="2" stroke={s.color} strokeWidth="2" strokeDasharray={s.dashed ? "3 3" : undefined} />
            </svg>
            {s.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
