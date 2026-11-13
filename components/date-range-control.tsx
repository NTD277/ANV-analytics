import { DateRangePicker } from "@/components/client/date-range-picker";
import { COMPARE_PRESETS, formatRangeLabel, RANGE_PRESETS, type RangePreset, type ResolvedRange } from "@/lib/date-range";
import type { Locale } from "@/lib/i18n/config";
import { dates } from "@/lib/i18n/messages/dates";

/**
 * Server wrapper around <DateRangePicker>: builds localized labels from a ResolvedRange.
 * Pass `range = null` with `allowAll` for list pages whose default is "no date filter".
 */
export function DateRangeControl({
  lang,
  range,
  today,
  allowAll = false,
  withComparison = false,
  presets = RANGE_PRESETS,
}: {
  lang: Locale;
  range: ResolvedRange | null;
  today: string;
  allowAll?: boolean;
  withComparison?: boolean;
  presets?: readonly RangePreset[];
}) {
  const t = dates[lang];
  const label = !range
    ? t.allTime
    : range.preset === "custom"
      ? formatRangeLabel(range.from, range.to, lang)
      : t[range.preset];

  return (
    <DateRangePicker
      value={range ? range.preset : null}
      from={range?.from ?? null}
      to={range?.to ?? null}
      today={today}
      label={label}
      presets={presets.map((p) => ({ value: p, label: t[p] }))}
      labels={{ custom: t.custom, start: t.start, end: t.end, apply: t.apply, cancel: t.cancel, allTime: t.allTime, compareTo: t.compareTo }}
      allowAll={allowAll}
      comparison={
        withComparison && range
          ? {
              value: range.compare,
              label:
                range.compare === "none" || !range.compareFrom || !range.compareTo
                  ? t.none
                  : `${t.compareTo}: ${formatRangeLabel(range.compareFrom, range.compareTo, lang)}`,
              options: COMPARE_PRESETS.map((c) => ({ value: c, label: t[c] })),
            }
          : undefined
      }
    />
  );
}
