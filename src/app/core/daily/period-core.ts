import type { DateLocale } from "../templates/template-core";
import { FORMAT_SOURCE, formatMoment } from "../templates/template-core";
import type { DailyConfig, PathReader } from "./daily-core";
import { dailyReader, nameBelow, namePattern, readName, trimSlashes } from "./daily-core";

/** A span of days that has one note. */
export type Period = "week" | "month";

/** Where the notes of a period are and how they are named. */
export interface PeriodConfig {
  folder: string;
  format: string;
  locale: DateLocale;
}

/** What a note named after a date is the note of. */
export type DatedKind = "day" | Period;

export interface DatedNote {
  kind: DatedKind;
  /** The day of a daily note, else the first day of the period; in the zone of the device. */
  day: Date;
}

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

  // A field as the getters below: the `Date` of a faked clock (Playwright) returns a plain date from
  // its constructor, which has the fields of this class but not its methods.
  private readonly clock = () => new Date(this.getTime() + this.east * 60_000);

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

/** The path, without `.md`, of the note of the period that starts on `first` (midnight UTC). */
function pathOf(first: Date, config: PeriodConfig): string {
  // The name depends on the day alone, so a token of the time or the offset does not split a period.
  const name = formatMoment(new ClockDate(first.getTime(), 0), config.format, config.locale);
  return trimSlashes(config.folder ? `${config.folder}/${name}` : name);
}

/**
 * The note of the period of `day`: its vault-relative path and the moment that fills its template
 * (the first day with the time of now). The same as `nixe weekly` and `nixe monthly` build for today.
 */
export function periodNote(
  period: Period,
  now: Date,
  config: PeriodConfig,
  day: Date = now,
): { path: string; filled: Date } {
  const first = firstDay(period, day, config.format, config.locale);
  const path = pathOf(first, config);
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

/**
 * Reads the paths of the notes of a period as the first day of it. A path counts only when it is
 * exactly the one made for that day. It reads none when the format has no year, or no number of the
 * week (for a month: no month). When a format names two periods alike (`YYYY-[W]ww` around New
 * Year), the one in the year of the name wins. As `moment/period_pattern.rs`, which also takes the
 * German names of months that the format does not make.
 */
export function periodReader(period: Period, config: PeriodConfig): PathReader {
  const pattern = namePattern(trimSlashes(config.format), config.locale, true);
  const has = (part: (typeof pattern.parts)[number]) => pattern.parts.includes(part);
  const numbered = period === "week" ? has("week") : has("month") || has("monthName");
  if (!numbered || !(has("year") || has("shortYear"))) return () => null;
  return (path) => {
    const name = nameBelow(config.folder, path);
    const numbers = name === null ? null : readName(pattern, name);
    if (!numbers) return null;
    // The year may be that of a week, which differs from the calendar year at its turn.
    for (const year of [numbers.year, numbers.year + 1, numbers.year - 1]) {
      // Week 1 holds 1 January in English and 4 January by ISO 8601.
      const days =
        period === "week"
          ? [1, 4].map((day) => new Date(year, 0, day + 7 * (numbers.week - 1)))
          : [new Date(year, numbers.month - 1, 1)];
      for (const day of days) {
        const first = firstDay(period, day, config.format, config.locale);
        if (pathOf(first, config) === path.slice(0, -3))
          return new Date(first.getUTCFullYear(), first.getUTCMonth(), first.getUTCDate());
      }
    }
    return null;
  };
}

/**
 * Tells which kind of note a path is, and of which day. A path that could be of two kinds is daily
 * before weekly before monthly; a kind without a configuration is left out.
 */
export function datedReader(configs: {
  day: Pick<DailyConfig, "folder" | "format" | "locale">;
  week: PeriodConfig | null;
  month: PeriodConfig | null;
}): (path: string) => DatedNote | null {
  const readers: [DatedKind, PathReader][] = [["day", dailyReader(configs.day)]];
  if (configs.week) readers.push(["week", periodReader("week", configs.week)]);
  if (configs.month) readers.push(["month", periodReader("month", configs.month)]);
  return (path) => {
    for (const [kind, read] of readers) {
      const day = read(path);
      if (day) return { kind, day };
    }
    return null;
  };
}

/**
 * The existing note of the kind of `from` nearest before (`-1`) or after (`1`) it among `files`
 * (vault-relative paths); null when there is none.
 */
export function neighborNote(
  files: readonly string[],
  from: DatedNote,
  direction: -1 | 1,
  read: (path: string) => DatedNote | null,
): string | null {
  const origin = new Date(from.day).setHours(0, 0, 0, 0);
  let best: { path: string; time: number } | null = null;
  for (const path of files) {
    const note = read(path);
    if (note?.kind !== from.kind) continue;
    const time = note.day.getTime();
    if (direction === -1 ? time >= origin : time <= origin) continue;
    if (!best || (direction === -1 ? time > best.time : time < best.time)) best = { path, time };
  }
  return best?.path ?? null;
}
