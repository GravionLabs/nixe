let current = "en-US";

/** Sets the locale of the UI language; `main.ts` calls it once at startup, before the app starts. */
export function setUiLocale(locale: string): void {
  current = locale;
}

/** The locale of the UI language (`en-US` or `de`), for texts built in plain functions. */
export function uiLocale(): string {
  return current;
}

/**
 * The plural form of a count in the UI language. `$localize` does not evaluate ICU at runtime, so a
 * text with a count in TypeScript is one message per form, picked with this (templates use ICU).
 */
export function pluralForm(count: number): "one" | "other" {
  return new Intl.PluralRules(uiLocale()).select(count) === "one" ? "one" : "other";
}
