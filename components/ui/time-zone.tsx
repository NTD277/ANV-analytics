import { formatTimeZone } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { IconGlobe } from "./icons";
import { InfoTip } from "./info-tip";
import { cx } from "./primitives";

/**
 * "Giờ cửa hàng: GMT−8 · Los Angeles" / "Store time: UTC": which clock a store page's dates and times are on.
 * They are all in the store's time zone, not the viewer's (a team in GMT+7 otherwise reads "8:42" at 15:42).
 * A tap or click opens the explanation with the IANA zone.
 *
 * `at` = a date the page already has — the store's `today` ("YYYY-MM-DD") or a timestamp it shows — which picks
 * the daylight-saving offset and keeps the clock out of prerendering (see formatTimeZone).
 * DateRangeControl renders it next to the date button when given `timeZone`; pages without a date control
 * (order detail …) can render it themselves, e.g. in the Page subtitle.
 */
export function StoreTimeZone({
  timeZone,
  lang,
  at,
  className,
}: {
  timeZone: string;
  lang: Locale;
  at: Date | string | number;
  className?: string;
}) {
  const t = common[lang];
  const label = fmt(t.storeTime, { zone: formatTimeZone(timeZone, lang, at) });
  return (
    <span className={cx("inline-flex items-center gap-1 text-xs whitespace-nowrap text-subdued", className)}>
      <IconGlobe size={14} className="shrink-0" />
      <InfoTip label={label} trigger={label}>
        {fmt(t.storeTimeHint, { zone: timeZone })}
      </InfoTip>
    </span>
  );
}
