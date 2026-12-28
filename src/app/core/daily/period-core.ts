import type { DateLocale } from "../templates/template-core";
import { FORMAT_SOURCE, formatMoment } from "../templates/template-core";
import { trimSlashes } from "./daily-core";

/** A span of days that has one note. */
export type Period = "week" | "month";

/** The tokens of the ISO week, which starts on Monday in every language. */
const ISO_WEEK_TOKENS = new Set(["GGGG", "GG", "WW", "W", "Wo"]);

/**
 * The first day of the week or month of `date`, at midnight UTC. A week starts on the day of
 * `locale`; on Monday when `format` holds a token of the ISO week. As `moment/period.rs`.
 */
export function firstDay(period: Period, date: Date, format: string, locale: DateLocale): Date {
  let days = date.getDate() - 1;
  if (period === "week") {
    const iso = [...format.matchAll(new RegExp(FORMAT_SOURCE, "g"))].some(
      (m) => m[1] === undefined && ISO_WEEK_TOKENS.has(m[0]),
    );
    days = (date.getDay() + (locale === "de" || iso ? 6 : 0)) % 7;
  }
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() - days));
}

/** A moment as a clock `east` minutes ahead of UTC shows it, whatever the zone of the device. */
class ClockDate extends Date {
  constructor(
    time: number,
    private readonly east: number,
  ) {
    super(time);
  }

  private clock(): Date {
    return new Date(this.getTime() + this.east * 60_000);
  }

  override getFullYear = () => this.clock().getUTCFullYear();
  override getMonth = () => this.clock().getUTCMonth();
  override getDate = () => this.clock().getUTCDate();
  override getDay = () => this.clock().getUTCDay();
  override getHours = () => this.clock().getUTCHours();
  override getMinutes = () => this.clock().getUTCMinutes();
  override getSeconds = () => this.clock().getUTCSeconds();
  override getMilliseconds = () => this.clock().getUTCMilliseconds();
  override getTimezoneOffset = () => 0 - this.east;
}

/**
 * The note of the period of `now`: its vault-relative path and the moment that fills its template
 * (the first day with the time of now). The same as `nixe weekly` and `nixe monthly` build.
 */
export function periodNote(
  period: Period,
  now: Date,
  config: { folder: string; format: string; locale: DateLocale },
): { path: string; filled: Date } {
  const first = firstDay(period, now, config.format, config.locale);
  // The name depends on the day alone, so a token of the time or the offset does not split a period.
  const name = formatMoment(new ClockDate(first.getTime(), 0), config.format, config.locale);
  const path = trimSlashes(config.folder ? `${config.folder}/${name}` : name);
  if (
    !path ||
    path.includes(":") ||
    path.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    throw new Error(
      $localize`:@@daily.error.notInVault:${path || config.format}:path:: not a path in the vault.`,
    );
  }
  const east = -now.getTimezoneOffset();
  const clock = Date.UTC(
    first.getUTCFullYear(),
    first.getUTCMonth(),
    first.getUTCDate(),
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
    now.getMilliseconds(),
  );
  return { path: `${path}.md`, filled: new ClockDate(clock - east * 60_000, east) };
}
