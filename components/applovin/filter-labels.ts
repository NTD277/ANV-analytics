import { dimValueLabel, EMPTY_VALUE, type FilterDimKey } from "@/lib/applovin/params";
import { intlLocale, type Locale } from "@/lib/i18n/config";

/**
 * How a filter value is named in the "Customize filters" card — its value picker, the picker's trigger and the
 * collapsed summary. Shared by the card's server part (labels of the values already in the URL) and the values route
 * (the picker's options), so both say the same thing; call it on the SERVER only and pass the strings down (ICU
 * region names differ between Node and browsers: formatting in a client render would risk a hydration mismatch).
 *
 *  - Country / Region: "US — United States" (code first, like AppLovin's own picker; the name in the UI language);
 *  - AppLovin's empty value (EMPTY_VALUE, e.g. Target event "" of a non-CPE campaign): `noneLabel` ("(none)");
 *  - everything else as the table shows it (lib/applovin/params.ts dimValueLabel): hours "13:00", Goal type
 *    "IAP_ROAS" → "ROAS", Day target "0" → "Day 0", audience "universal" → "Universal".
 * Campaign and creative-set values are ids: their names come with AppLovin's data (getAppLovinValues), not from here.
 */
export function filterValueLabel(dim: FilterDimKey, value: string, lang: Locale, noneLabel: string): string {
  if (value === EMPTY_VALUE || value === "") return noneLabel;
  if (dim === "country") {
    const code = value.toUpperCase();
    const name = regionName(code, lang);
    return name ? `${code} — ${name}` : code;
  }
  return dimValueLabel(dim, value, lang);
}

/** A campaign / creative-set id whose name is unknown (no data in AppLovin's window): its start, like AppLovin's ids. */
export function shortId(id: string): string {
  return id.length > 10 ? `${id.slice(0, 8)}…` : id;
}

const regionNames = new Map<Locale, Intl.DisplayNames | null>();

function regionName(code: string, lang: Locale): string | null {
  if (!regionNames.has(lang)) {
    try {
      regionNames.set(lang, new Intl.DisplayNames([intlLocale[lang]], { type: "region" }));
    } catch {
      regionNames.set(lang, null);
    }
  }
  try {
    const name = regionNames.get(lang)?.of(code);
    return name && name !== code ? name : null;
  } catch {
    return null; // not a region code Intl knows ("XK" on an old ICU, "ZZ")
  }
}
