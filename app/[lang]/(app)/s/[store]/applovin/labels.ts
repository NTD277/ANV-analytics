import type { AppLovinDateRangeProps } from "@/components/applovin/date-range";
import type { ColumnGroup, ReportToolbarLabels } from "@/components/applovin/report-toolbar";
import type { SavedReportsLabels } from "@/components/applovin/saved-reports";
import { addDays, type RangePreset } from "@/lib/date-range";
import { METRIC_GROUPS, METRICS } from "@/lib/applovin/columns";
import { APPLOVIN_PRESETS, DEFAULT_RANGE, LOOKBACK_DAYS, type AppLovinQuery } from "@/lib/applovin/params";
import { fmt, type Locale } from "@/lib/i18n/config";
import { applovinMessages } from "@/lib/i18n/messages/applovin";
import { common } from "@/lib/i18n/messages/common";
import { dates } from "@/lib/i18n/messages/dates";

/**
 * The AppLovin report's client islands get their texts as props (the client has no i18n runtime): these build them,
 * on the server, from applovinMessages / dates / common and the parsed query. Metric and group names come from
 * lib/applovin/columns.ts (metric names are AppLovin's English ones in both languages: user's decision 7).
 */

/** A preset's name as AppLovin's picker words it: "This week" / "This month" for the to-date presets. */
export function presetLabel(preset: RangePreset, lang: Locale): string {
  const t = applovinMessages[lang];
  if (preset === "week_to_date") return t.thisWeek;
  if (preset === "month_to_date") return t.thisMonth;
  return dates[lang][preset];
}

/**
 * The date control's props: AppLovin's label ("Today: 2026-11-30 - 2026-11-30", a custom range as its two dates),
 * its presets in AppLovin's order, and the calendar's bounds — today (UTC) back to AppLovin's oldest start.
 */
export function dateRangeProps(lang: Locale, query: AppLovinQuery): AppLovinDateRangeProps {
  const t = applovinMessages[lang];
  const d = dates[lang];
  return {
    value: query.range,
    from: query.from,
    to: query.to,
    today: query.today,
    min: addDays(query.today, -LOOKBACK_DAYS),
    label: query.range === "custom" ? `${query.from} - ${query.to}` : fmt(t.rangeLabel, { preset: presetLabel(query.range, lang), from: query.from, to: query.to }),
    lang,
    presets: APPLOVIN_PRESETS.map((p) => ({ value: p, label: presetLabel(p, lang) })),
    defaultPreset: DEFAULT_RANGE,
    labels: {
      custom: d.custom,
      dateRange: d.dateRange,
      apply: d.apply,
      cancel: d.cancel,
      prevMonth: d.prevMonth,
      nextMonth: d.nextMonth,
      pickEnd: d.pickEnd,
      utc: t.utc,
      utcHint: t.utcHint,
    },
  };
}

export function toolbarLabels(lang: Locale): ReportToolbarLabels {
  const t = applovinMessages[lang];
  return {
    attribution: t.attribution,
    attr_click_and_view: t.attr_click_and_view,
    attr_click: t.attr_click,
    attributionHint: t.attributionHint,
    columns: t.columns,
    columnsHint: t.columnsHint,
    columnsReset: t.columnsReset,
    unavailableNote: t.unavailableNote,
    cohort: t.cohort,
    realtime: t.realtime,
    cohortHint: t.cohortHint,
    realtimeHint: t.realtimeHint,
    reportMode: t.reportMode,
    export: t.export,
    exportHint: t.exportHint,
    exporting: t.exporting,
    exportFailed: t.exportFailed,
  };
}

/** The Columns chooser's sections, in AppLovin's order (delivery, purchases, revenue, ROAS, CPP, new customers …). */
export function columnGroups(lang: Locale): ColumnGroup[] {
  const t = applovinMessages[lang];
  return METRIC_GROUPS.map((g) => ({
    key: g,
    label: t[`group_${g}`],
    metrics: METRICS.filter((m) => m.group === g).map((m) => ({ key: m.key, label: m.label })),
  })).filter((g) => g.metrics.length > 0);
}

export function savedReportsLabels(lang: Locale): SavedReportsLabels {
  const t = applovinMessages[lang];
  const c = common[lang];
  return {
    saveReport: t.saveReport,
    savedReports: t.savedReports,
    reportName: t.reportName,
    reportNamePlaceholder: t.reportNamePlaceholder,
    saveReportHint: t.saveReportHint,
    saveReportDone: t.saveReportDone,
    saveReportReplace: t.saveReportReplace,
    saveReportFailed: t.saveReportFailed,
    noSavedReports: t.noSavedReports,
    openReport: t.openReport,
    deleteReport: t.deleteReport,
    currentReport: t.currentReport,
    save: c.save,
    cancel: c.cancel,
  };
}
