import { Suspense } from "react";
import { Skeleton } from "@/components/ui/primitives";
import { dimensionDef, FILTER_DIMS, HIDDEN_DIMENSIONS, LOOKBACK_DAYS, type AppLovinQuery } from "@/lib/applovin/params";
import { getAppLovinValues } from "@/lib/applovin/report";
import { addDays } from "@/lib/date-range";
import { fmt, intlLocale, type Locale } from "@/lib/i18n/config";
import { applovinFiltersMessages } from "@/lib/i18n/messages/applovin-filters";
import { FilterCard, type ValueLabels } from "./filter-card";
import { filterValueLabel, shortId } from "./filter-labels";

/**
 * "Customize filters" — the AppLovin report's grouping and filter card, between the page header and the results
 * (app/[lang]/(app)/s/[store]/applovin/page.tsx). A copy of the card on AppLovin's Reporting page (user's request,
 * 2026-11-30); the interactive part is the client island in filter-card.tsx, which explains the draft / ▶ Run model.
 *
 * This server part only prepares what the island can't know or mustn't compute itself:
 *  - the names of the values already in the URL. Campaign and creative-set filters hold ids (names repeat and may
 *    contain commas, which AppLovin's comma-separated filters can't match), so a shared link, a saved report or a
 *    reload would otherwise show "5227c0ac…" until the picker is opened. They come from getAppLovinValues over
 *    AppLovin's whole window — the very cache entry the picker's values route reads (the route clamps to the same
 *    window), so naming them costs at most one AppLovin call per row and day, and opening that picker is then free.
 *    Countries are named here in the page's language ("US — United States": ICU differs between Node and browsers, so
 *    never in a client render);
 *  - the note about AppLovin's rows a Report Key can't serve (decision 3: hidden, with one short note), as a localized
 *    list.
 *
 * It renders inside the page's suspended View, but has a Suspense boundary of its own so a slow name lookup never
 * holds back the rest of the page (the fallback is a static outline of the card). The boundary is always there, with
 * or without a lookup, so the island keeps its place in the tree — and its state (open / closed, the loaded lists) —
 * across reports.
 */
export function CustomizeFilters(props: {
  lang: Locale;
  storeId: string;
  /** The report page's path ("/vi/s/sol/applovin"). */
  path: string;
  /** The parsed URL of the report on screen. */
  query: AppLovinQuery;
  /** Today in UTC ("YYYY-MM-DD"), read by the page after its session check. */
  today: string;
}) {
  return (
    <Suspense fallback={<CustomizeFiltersSkeleton lang={props.lang} />}>
      <LabelledCard {...props} />
    </Suspense>
  );
}

async function LabelledCard({ lang, storeId, path, query, today }: Parameters<typeof CustomizeFilters>[0]) {
  const t = applovinFiltersMessages[lang];
  const labels = await committedLabels(storeId, query, today, lang);
  const names = HIDDEN_DIMENSIONS.map((d) => d.label);
  let list: string;
  try {
    list = new Intl.ListFormat(intlLocale[lang], { type: "conjunction" }).format(names);
  } catch {
    list = names.join(", ");
  }
  return (
    <FilterCard
      t={t}
      path={path}
      today={today}
      committed={{ group: query.group, gran: query.gran, filters: query.filters }}
      labels={labels}
      hiddenNote={fmt(t.hiddenNote, { names: list })}
    />
  );
}

/**
 * Names of the filter values in the URL, per row. "contains" texts need none (they are shown as typed). An id AppLovin
 * no longer reports (no data in its window, a failed lookup) keeps its start ("5227c0ac…"), like AppLovin's ids.
 */
async function committedLabels(storeId: string, query: AppLovinQuery, today: string, lang: Locale): Promise<ValueLabels> {
  const t = applovinFiltersMessages[lang];
  const oldest = addDays(today, -LOOKBACK_DAYS);
  const out: ValueLabels = {};
  await Promise.all(
    FILTER_DIMS.map(async (dim) => {
      const f = query.filters[dim];
      if (!f?.values.length || f.op === "contains") return;
      const map: Record<string, string> = {};
      if (dimensionDef(dim).idColumn) {
        const res = await getAppLovinValues(storeId, dim, oldest, today);
        const known = new Map(res.ok ? res.data.map((v) => [v.value, v.label] as const) : []);
        for (const v of f.values) map[v] = known.get(v) ?? shortId(v);
      } else {
        for (const v of f.values) map[v] = filterValueLabel(dim, v, lang, t.noneValue);
      }
      out[dim] = map;
    }),
  );
  return out;
}

/**
 * The card's outline while the names load (static, nothing to click yet): the island replaces it once they are known.
 * Collapsed, like the card itself on load — just its header bar, so nothing jumps when the island arrives.
 */
function CustomizeFiltersSkeleton({ lang }: { lang: Locale }) {
  return (
    <section aria-busy="true" className="rounded-[var(--radius-card)] bg-surface shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <h2 className="text-[13px] leading-5 font-semibold text-ink">{applovinFiltersMessages[lang].title}</h2>
        <Skeleton className="h-7 w-28" />
      </div>
    </section>
  );
}
