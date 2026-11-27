import { SortMenu, TransitionLink } from "@/components/client/filters";
import { hrefWith } from "@/components/ui/nav";
import { buttonClass, cx } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n/config";
import { storesMessages } from "@/lib/i18n/messages/stores";
import { HIDE_IDLE, HIDE_PARAM, HOME_SORT_KEYS, sortLabel, type HomeNav, type HomeView } from "./store-table";

/**
 * The home toolbar's view controls, beside the date range: the sort menu (default "Group by login email" = the
 * streaming table; a KPI = one ranked list, which waits for every store) and "Hide stores with no orders". The
 * KPI column headers sort too, but they are hidden in the card layout, so the menu is the way there on tablets
 * and phones: picking a KPI ranks it highest first, like a header's first click, and its "highest / lowest first"
 * radios flip it. Both live in the URL (?sort=&dir=, ?hide=idle), so a view can be bookmarked.
 */
export function HomeViewControls({ lang, view, nav }: { lang: Locale; view: HomeView; nav: HomeNav }) {
  const t = storesMessages[lang];
  return (
    <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
      <SortMenu
        label={t.sortBy}
        value={view.sort ?? ""}
        options={[{ value: "", label: t.groupByEmail }, ...HOME_SORT_KEYS.map((key) => ({ value: key, label: sortLabel(lang, key) }))]}
        dirParam="dir"
        dir={view.dir}
        dirLabels={{ asc: t.sortAsc, desc: t.sortDesc }}
      />
      <TransitionLink
        href={hrefWith(nav.path, nav.sp, { [HIDE_PARAM]: view.hideIdle ? null : HIDE_IDLE })}
        className={cx(buttonClass("secondary"), "h-8 px-2.5 text-xs")}
      >
        {/* the label says what a click does: hide them, or show them again */}
        {view.hideIdle ? t.showIdle : t.hideIdle}
      </TransitionLink>
    </div>
  );
}
