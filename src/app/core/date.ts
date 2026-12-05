import { uiLocale } from "./i18n/ui-locale";

/** A day as the app shows it, in the UI language. */
export function displayDate(date: Date): string {
  return date.toLocaleDateString(uiLocale(), { year: "numeric", month: "short", day: "numeric" });
}
