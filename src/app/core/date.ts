/** A day as the app shows it, in the locale of the system. */
export function displayDate(date: Date): string {
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
