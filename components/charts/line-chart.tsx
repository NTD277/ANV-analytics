import { ChartHover, type HoverPoint } from "./chart-hover";
import { niceTicks, pickLabelIndices } from "./scale";

/**
 * Server-rendered SVG line chart in the Shopify Analytics style:
 * solid line for the current period, dashed lighter line for the comparison period.
 * All labels are pre-formatted on the server; the only client JS is the hover tooltip.
 */

export type LineSeries = {
  /** Legend label, e.g. "Nov 1–Nov 30, 2026". */
  label: string;
  values: number[];
  variant: "current" | "comparison";
};

const W = 600;
const H = 200;

const COLORS = {
  current: "var(--color-chart-1)",
  comparison: "var(--color-chart-1-soft)",
};

export function LineChart({
  series,
  xLabels,
  tooltipTitles,
  formatValue,
  height = 220,
  area = true,
}: {
  series: LineSeries[];
  /** One label per point index (same length as the longest series), shown sparsely on the x axis. */
  xLabels: string[];
  /** Per-index tooltip heading for each series, e.g. [["Nov 3, 2026", "Oct 4, 2026"], ...]. */
  tooltipTitles?: string[][];
  /** Server-side formatter for y ticks and tooltip values. */
  formatValue: (n: number) => string;
  height?: number;
  area?: boolean;
}) {
  const count = Math.max(1, ...series.map((s) => s.values.length));
  const ticks = niceTicks(series.flatMap((s) => s.values));
  const yMin = ticks[0];
  const yMax = ticks[ticks.length - 1];
  const x = (i: number) => (count === 1 ? W / 2 : (i / (count - 1)) * W);
  const y = (v: number) => H - ((v - yMin) / (yMax - yMin || 1)) * H;

  const paths = series.map((s) => {
    const pts = s.values.map((v, i) => `${x(i).toFixed(1)},${y(Number.isFinite(v) ? v : 0).toFixed(1)}`);
    return { s, line: pts.length ? `M${pts.join("L")}` : "", areaPath: pts.length ? `M${x(0)},${H}L${pts.join("L")}L${x(s.values.length - 1)},${H}Z` : "" };
  });

  const hover: HoverPoint[] = Array.from({ length: count }, (_, i) => ({
    rows: series
      .filter((s) => i < s.values.length)
      .map((s, si) => ({
        title: tooltipTitles?.[i]?.[si] ?? xLabels[i] ?? "",
        value: formatValue(s.values[i]),
        color: COLORS[s.variant],
        dashed: s.variant === "comparison",
      })),
    yPct: series[0] && i < series[0].values.length ? (y(series[0].values[i]) / H) * 100 : 50,
  }));

  const labelIdx = pickLabelIndices(xLabels.length);

  return (
    <figure className="m-0">
      <div className="flex" style={{ height }}>
        {/* y axis */}
        <div className="relative w-12 shrink-0 text-[11px] text-subdued tnum">
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute right-2 -translate-y-1/2 whitespace-nowrap"
              style={{ top: `${(y(t) / H) * 100}%` }}
            >
              {formatValue(t)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
            {ticks.map((t) => (
              <line key={t} x1={0} x2={W} y1={y(t)} y2={y(t)} stroke="var(--color-chart-grid)" vectorEffect="non-scaling-stroke" />
            ))}
            {area
              ? paths
                  .filter((p) => p.s.variant === "current")
                  .map((p, i) => <path key={`a${i}`} d={p.areaPath} fill="var(--color-chart-1)" opacity={0.08} />)
              : null}
            {[...paths].reverse().map((p, i) => (
              <path
                key={i}
                d={p.line}
                fill="none"
                stroke={COLORS[p.s.variant]}
                strokeWidth={2}
                strokeDasharray={p.s.variant === "comparison" ? "4 4" : undefined}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
          </svg>
          <ChartHover points={hover} />
        </div>
      </div>
      {/* x axis */}
      <div className="relative ml-12 h-5 text-[11px] text-subdued">
        {labelIdx.map((i) => (
          <span
            key={i}
            className="absolute top-1 whitespace-nowrap"
            style={{
              left: `${count === 1 ? 50 : (i / (count - 1)) * 100}%`,
              transform: i === 0 ? "none" : i === count - 1 ? "translateX(-100%)" : "translateX(-50%)",
            }}
          >
            {xLabels[i]}
          </span>
        ))}
      </div>
      {series.length > 1 ? (
        <figcaption className="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-subdued">
          {series.map((s) => (
            <span key={s.label + s.variant} className="inline-flex items-center gap-1.5">
              <svg width="16" height="4" aria-hidden>
                <line x1="0" x2="16" y1="2" y2="2" stroke={COLORS[s.variant]} strokeWidth="2" strokeDasharray={s.variant === "comparison" ? "3 3" : undefined} />
              </svg>
              {s.label}
            </span>
          ))}
        </figcaption>
      ) : null}
    </figure>
  );
}
