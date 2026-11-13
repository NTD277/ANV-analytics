export const locales = ["en", "vi"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "en";
export const LOCALE_COOKIE = "lang";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

/** BCP-47 tag used by Intl formatters for each UI language. */
export const intlLocale: Record<Locale, string> = {
  en: "en-US",
  vi: "vi-VN",
};

/**
 * A message bundle is declared once per feature as `{ en: {...}, vi: {...} }`.
 * `defineMessages` forces the Vietnamese bundle to have exactly the English keys.
 */
export function defineMessages<T extends Record<string, string>>(bundle: {
  en: T;
  vi: { [K in keyof T]: string };
}): Record<Locale, { [K in keyof T]: string }> {
  return bundle;
}

/** Replace `{name}` placeholders. */
export function fmt(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in values ? String(values[key]) : `{${key}}`,
  );
}
