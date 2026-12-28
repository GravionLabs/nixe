import type { DateLocale } from "../templates/template-core";
import {
  DEFAULT_DATE_FORMAT,
  FORMAT_SOURCE,
  GERMAN_MONTHS,
  LONG_FORMATS,
  formatMoment,
} from "../templates/template-core";

export interface DailyConfig {
  /** Vault-relative folder without slashes at the ends; empty is the vault root. */
  folder: string;
  /** Moment format of the note name; may contain `/` for nested folders (`YYYY/MM/YYYY-MM-DD`). */
  format: string;
  /** Vault-relative path of the template note without `.md`; empty for none. */
  template: string;
  /** Of the locale tokens in `format`; English without one. */
  locale?: DateLocale;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function trimSlashes(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

/** Vault-relative path of the daily note of `date`, with `.md`. */
export function dailyPath(
  date: Date,
  config: Pick<DailyConfig, "folder" | "format" | "locale">,
): string {
  const format = config.format.trim() || DEFAULT_DATE_FORMAT;
  const name = trimSlashes(formatMoment(date, format, config.locale));
  const folder = trimSlashes(config.folder);
  const path = folder ? `${folder}/${name}` : name;
  if (!name || path.split("/").some((part) => part === "" || part === "." || part === "..")) {
    throw new Error(
      $localize`:@@daily.error.notInVault:${path || config.format}:path:: not a path in the vault.`,
    );
  }
  return `${path}.md`;
}

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Reads the vault-relative path of a note as the day it stands for; null when it is no such note. */
export type PathReader = (path: string) => Date | null;

type NamePart = "year" | "shortYear" | "month" | "monthName" | "day" | "week";

export interface NamePattern {
  re: RegExp;
  /** What the capture groups hold, in their order. */
  parts: NamePart[];
}

/** The numbers in the name of a note; 0 for one that the format does not hold. */
export interface NameNumbers {
  year: number;
  month: number;
  day: number;
  week: number;
}

/**
 * A pattern for the note names of a format: year, month and day are read, with `weeks` also the
 * week and the years of a week. Other tokens match anything. As `push_pattern` in
 * `moment/daily_pattern.rs`.
 */
export function namePattern(format: string, locale: DateLocale = "en", weeks = false): NamePattern {
  // `L` and `LL` are read like the formats they stand for.
  const long = LONG_FORMATS[locale];
  const expanded = format.replace(new RegExp(FORMAT_SOURCE, "g"), (t) =>
    t === "L" ? long.L : t === "LL" ? long.LL : t,
  );
  const monthNames = locale === "de" ? [...MONTHS, ...GERMAN_MONTHS] : MONTHS;
  const token = new RegExp(FORMAT_SOURCE, "g");
  const parts: NamePart[] = [];
  let source = "";
  let at = 0;
  const capture = (part: NamePart, pattern: string) => {
    parts.push(part);
    return `(${pattern})`;
  };
  for (let m = token.exec(expanded); m; m = token.exec(expanded)) {
    source += escapeRe(expanded.slice(at, m.index));
    at = m.index + m[0].length;
    const t = m[0];
    if (m[1] !== undefined) source += escapeRe(m[1]);
    else if (t === "YYYY" || (weeks && (t === "gggg" || t === "GGGG")))
      source += capture("year", "\\d{4}");
    else if (t === "YY" || (weeks && (t === "gg" || t === "GG")))
      source += capture("shortYear", "\\d{2}");
    else if (t === "MM") source += capture("month", "\\d{2}");
    else if (t === "M") source += capture("month", "\\d{1,2}");
    else if (t === "MMMM") source += capture("monthName", monthNames.join("|"));
    else if (t === "MMM")
      source += capture("monthName", MONTHS.map((n) => n.slice(0, 3)).join("|"));
    else if (t === "DD") source += capture("day", "\\d{2}");
    else if (t === "D") source += capture("day", "\\d{1,2}");
    else if (t === "Do") source += `${capture("day", "\\d{1,2}")}(?:st|nd|rd|th)`;
    else if (weeks && (t === "ww" || t === "WW")) source += capture("week", "\\d{2}");
    else if (weeks && (t === "w" || t === "W")) source += capture("week", "\\d{1,2}");
    else if (weeks && (t === "wo" || t === "Wo"))
      source += `${capture("week", "\\d{1,2}")}(?:st|nd|rd|th|\\.)`;
    else source += "[^/]+?";
  }
  source += escapeRe(expanded.slice(at));
  return { re: new RegExp(`^${source}$`), parts };
}

/** The numbers in `name`, or null when it does not match the pattern. */
export function readName(pattern: NamePattern, name: string): NameNumbers | null {
  const m = pattern.re.exec(name);
  if (!m) return null;
  const numbers: NameNumbers = { year: 0, month: 0, day: 0, week: 0 };
  pattern.parts.forEach((part, i) => {
    const v = m[i + 1];
    if (part === "shortYear") numbers.year = 2000 + Number(v);
    else if (part === "monthName") {
      const english = MONTHS.findIndex((n) => n.startsWith(v));
      numbers.month = (english < 0 ? GERMAN_MONTHS.indexOf(v) : english) + 1;
    } else numbers[part] = Number(v);
  });
  return numbers;
}

/** The name of the note at `path` below `folder`, without `.md`; null when it is no note there. */
export function nameBelow(folder: string, path: string): string | null {
  if (!path.toLowerCase().endsWith(".md")) return null;
  const name = path.slice(0, -3);
  const trimmed = trimSlashes(folder);
  if (!trimmed) return name;
  return name.startsWith(`${trimmed}/`) ? name.slice(trimmed.length + 1) : null;
}

/**
 * Reads the paths of the daily notes (`folder/format.md`). It reads none when the format has no
 * year, month and day.
 */
export function dailyReader(config: Pick<DailyConfig, "folder" | "format" | "locale">): PathReader {
  const pattern = namePattern(config.format.trim() || DEFAULT_DATE_FORMAT, config.locale);
  const has = (...parts: NamePart[]) => parts.some((part) => pattern.parts.includes(part));
  if (!has("year", "shortYear") || !has("month", "monthName") || !has("day")) return () => null;
  return (path) => {
    const name = nameBelow(config.folder, path);
    const numbers = name === null ? null : readName(pattern, name);
    if (!numbers) return null;
    const { year, month, day } = numbers;
    const date = new Date(year, month - 1, day);
    const valid =
      date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
    return valid ? date : null;
  };
}
