import { DateRangePicker } from "@/components/client/date-range-picker";
import { StoreTimeZone } from "@/components/ui/time-zone";
import { COMPARE_PRESETS, formatRangeLabel, RANGE_PRESETS, type RangePreset, type ResolvedRange } from "@/lib/date-range";
import type { Locale } from "@/lib/i18n/config";
import { dates } from "@/lib/i18n/messages/dates";

/**
 * Server wrapper around <DateRangePicker>: builds localized labels from a ResolvedRange.
 * Pass `range = null` with `allowAll` for list pages whose default is "no date filter".
 * Pass the store's `timeZone` (ctx.timeZone) to say next to the date button which clock the dates follow
 * ("Giờ cửa hàng: GMT−8 · Los Angeles", see StoreTimeZone); its offset is taken on `today`.
 */
export function DateRangeControl({
  lang,
  range,
  today,
  allowAll = false,
  withComparison = false,
  presets = RANGE_PRESETS,
  timeZone,
}: {
  lang: Locale;
  range: ResolvedRange | null;
  today: string;
  allowAll?: boolean;
  withComparison?: boolean;
  presets?: readonly RangePreset[];
  timeZone?: string;
}) {
  const t = dates[lang];
  const label = !range
    ? t.allTime
    : range.preset === "custom"
      ? formatRangeLabel(range.from, range.to, lang)
      : t[range.preset];

  return (
    <>
      <DateRangePicker
        value={range ? range.preset : null}
        from={range?.from ?? null}
        to={range?.to ?? null}
        today={today}
        label={label}
        lang={lang}
        presets={presets.map((p) => ({ value: p, label: t[p] }))}
        labels={{
          custom: t.custom,
          dateRange: t.dateRange,
          apply: t.apply,
          cancel: t.cancel,
          prevMonth: t.prevMonth,
          nextMonth: t.nextMonth,
          pickEnd: t.pickEnd,
          allTime: t.allTime,
          compareTo: t.compareTo,
        }}
        allowAll={allowAll}
        comparison={
          withComparison && range
            ? {
                value: range.compare,
                // a period running to today is compared with the previous one cut at the same time of day
                // (ShopifyQL PERCENT_CHANGE, countKpis), not with its whole last day: say so
                label:
                  range.compare === "none" || !range.compareFrom || !range.compareTo
                    ? t.none
                    : `${t.compareTo}: ${formatRangeLabel(range.compareFrom, range.compareTo, lang)}${range.includesToday ? ` ${t.sameTime}` : ""}`,
                options: COMPARE_PRESETS.map((c) => ({ value: c, label: t[c] })),
              }
            : undefined
        }
      />
      {/* an item of the same flex-wrap row; on phones it goes last, after the short controls */}
      {timeZone ? <StoreTimeZone timeZone={timeZone} lang={lang} at={today} className="h-8 max-sm:order-last" /> : null}
    </>
  );
}
