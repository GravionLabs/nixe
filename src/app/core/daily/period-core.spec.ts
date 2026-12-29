import "@angular/localize/init";
import { describe, expect, it } from "vitest";

import shared from "../../../../src-tauri/tests/fixtures/periodic-notes.json";
import { formatMoment } from "../templates/template-core";
import { datedReader, firstDay, neighborNote, periodNote, periodReader } from "./period-core";

const noon = (day: string) => new Date(`${day}T12:00:00`);
const iso = (date: Date) => date.toISOString().slice(0, 10);

describe("firstDay", () => {
  // The table `moment/period.rs` runs too.
  it.each(shared.weekStarts)("starts the week of %s (%s)", (date, format, english, german) => {
    expect(iso(firstDay("week", noon(date), format, "en"))).toBe(english);
    expect(iso(firstDay("week", noon(date), format, "de"))).toBe(german);
  });

  it.each([
    ["2026-12-31", "2026-12-01"],
    ["2027-01-01", "2027-01-01"],
    ["2028-02-29", "2028-02-01"],
  ])("starts the month of %s on its first day", (date, expected) => {
    expect(iso(firstDay("month", noon(date), "GGGG-[W]WW", "en"))).toBe(expected);
  });
});

describe("periodNote", () => {
  const config = { folder: "", format: "YYYY-MM", locale: "en" as const };

  it("puts the note into the folder", () => {
    expect(periodNote("month", noon("2026-03-04"), { ...config, folder: "J/M" }).path).toBe(
      "J/M/2026-03.md",
    );
  });

  it.each(["[../]YYYY", "[C:]YYYY", "YYYY//MM", "[]"])("refuses the path of %s", (format) => {
    expect(() => periodNote("month", noon("2026-03-04"), { ...config, format })).toThrow(
      "not a path in the vault",
    );
  });

  it("fills the template with the first day, the time and the offset of now", () => {
    const now = new Date(2026, 9, 2, 14, 7, 9);
    const { filled } = periodNote("month", now, config);
    expect(formatMoment(filled, "YYYY-MM-DD HH:mm:ss Z")).toBe(
      `2026-10-01 14:07:09 ${formatMoment(now, "Z")}`,
    );
  });

  it("takes the period of another day and the time of now", () => {
    const now = new Date(2026, 9, 2, 14, 7, 9);
    const { path, filled } = periodNote("month", now, config, new Date(2025, 11, 31));
    expect(path).toBe("2025-12.md");
    expect(formatMoment(filled, "YYYY-MM-DD HH:mm:ss")).toBe("2025-12-01 14:07:09");
  });
});

describe("periodReader", () => {
  const read = (
    period: "week" | "month",
    locale: "en" | "de",
    format: string,
    path: string,
    folder = "",
  ) => {
    const day = periodReader(period, { folder, format, locale })(path);
    return day && formatMoment(day, "YYYY-MM-DD");
  };

  // The first weeks start on these days: a Sunday, and a Monday for German and the ISO week.
  const SUNDAY = [2025, 0, 5] as const;
  const MONDAY = [2025, 0, 6] as const;
  it.each([
    ["en", "gggg-[W]ww", SUNDAY],
    ["de", "gggg-[W]ww", MONDAY],
    ["en", "GGGG-[W]WW", MONDAY],
    ["de", "GGGG/[KW]WW", MONDAY],
    ["en", "YYYY/[W]ww", SUNDAY],
    ["de", "YYYY/[W]ww", MONDAY],
    ["en", "gg[w]w", SUNDAY],
    ["de", "wo [Woche] GG", MONDAY],
    ["en", "Wo [week] GGGG", MONDAY],
    ["en", "wo [week], MMMM YY", SUNDAY],
    ["de", "YYYY/gggg-MM [W]ww", MONDAY],
  ] as const)("%s %s: reads each week of four years back", (locale, format, [y, m, d]) => {
    const config = { folder: "J", format, locale };
    const reader = periodReader("week", config);
    for (let week = 0; week < 208; week++) {
      const first = new Date(y, m, d + 7 * week);
      const last = new Date(y, m, d + 7 * week + 6);
      const { path } = periodNote("week", last, config);
      expect(reader(path), path).toEqual(first);
    }
  });

  it.each([
    ["en", "YYYY-MM"],
    ["de", "YYYY/MMMM"],
    ["en", "MMM YY"],
    ["de", "LL"],
    ["en", "M.YYYY HHmm"],
  ] as const)("%s %s: reads each month of four years back", (locale, format) => {
    const config = { folder: "", format, locale };
    const reader = periodReader("month", config);
    for (let month = 0; month < 48; month++) {
      const { path } = periodNote("month", new Date(2025, month, 28), config);
      expect(reader(path), path).toEqual(new Date(2025, month, 1));
    }
  });

  it.each([
    ["en", "gggg-[W]ww", "2027-W01.md", "2026-12-27"],
    ["de", "gggg-[W]ww", "2026-W53.md", "2026-12-28"],
    ["en", "gggg-[W]ww", "2026-W53.md", null],
    ["de", "gggg-[W]ww", "2027-W53.md", null],
    ["en", "gggg-[W]ww", "2026-W00.md", null],
    ["en", "gggg-[W]ww", "2026-W5.md", null],
    ["en", "gggg-[W]ww", "2026-W05 Ideas.md", null],
    ["en", "gggg-[W]ww", "Other/2026-W05.md", null],
    ["en", "gggg-[W]ww", "2026-W05.png", null],
    // The week 53 of 2026 starts in December.
    ["de", "GGGG-MM [W]WW", "2026-12 W53.md", "2026-12-28"],
    ["de", "GGGG-MM [W]WW", "2026-11 W53.md", null],
    // The ISO year with the English week: the Monday after 1 January.
    ["en", "GGGG-[W]ww", "2023-W01.md", "2023-01-02"],
    // The weeks from 1 January and from 30 December 2024 are both named so.
    ["de", "YYYY-[W]ww", "2024-W01.md", "2024-01-01"],
  ] as const)("%s %s: the week of %s is %s", (locale, format, path, expected) => {
    expect(read("week", locale, format, path)).toBe(expected);
  });

  it.each([
    ["en", "YYYY-MM", "2026-13.md", null],
    ["en", "YYYY-MM", "2026-00.md", null],
    ["en", "YYYY-MM", "2026-3.md", null],
    ["de", "LL", "1. März 2026.md", "2026-03-01"],
    ["de", "LL", "2. März 2026.md", null],
    // `MMMM` is English in every vault.
    ["de", "MMMM YYYY", "March 2026.md", "2026-03-01"],
    ["de", "MMMM YYYY", "März 2026.md", null],
  ] as const)("%s %s: the month of %s is %s", (locale, format, path, expected) => {
    expect(read("month", locale, format, path)).toBe(expected);
  });

  it("reads only below the folder", () => {
    expect(read("month", "en", "YYYY-MM", "J/M/2026-03.md", "J/M")).toBe("2026-03-01");
    expect(read("month", "en", "YYYY-MM", "2026-03.md", "J/M")).toBeNull();
    expect(read("month", "en", "YYYY-MM", "J/M2/2026-03.md", "J/M")).toBeNull();
  });

  it.each([
    ["week", "[W]ww", "W05.md"],
    ["week", "gggg", "2026.md"],
    ["week", "YYYY-MM-DD", "2026-03-01.md"],
    ["week", "", ".md"],
    ["month", "YYYY", "2026.md"],
    ["month", "MM", "03.md"],
    ["month", "YYYY-[Q]Q", "2026-Q1.md"],
  ] as const)("reads no %s from the format %s", (period, format, path) => {
    expect(read(period, "en", format, path)).toBeNull();
  });
});

describe("datedReader", () => {
  const config = (format: string) => ({ folder: "", format, locale: "en" as const });

  it("tells the kind of a note and its day", () => {
    const read = datedReader({
      day: config("YYYY-MM-DD"),
      week: config("gggg-[W]ww"),
      month: config("YYYY-MM"),
    });
    expect(read("2026-03-04.md")).toEqual({ kind: "day", day: new Date(2026, 2, 4) });
    expect(read("2026-W10.md")).toEqual({ kind: "week", day: new Date(2026, 2, 1) });
    expect(read("2026-03.md")).toEqual({ kind: "month", day: new Date(2026, 2, 1) });
    expect(read("Note.md")).toBeNull();
  });

  it("takes daily before weekly before monthly", () => {
    const month = config("YYYY-MM-DD");
    const week = config("YYYY-MM-[0]w");
    // 1 March 2026 starts the week 10; 1 February the week 6.
    expect(datedReader({ day: config(""), week, month })("2026-02-06.md")?.kind).toBe("day");
    const day = config("YYYY");
    expect(datedReader({ day, week, month })("2026-02-06.md")?.kind).toBe("week");
    expect(datedReader({ day, week, month })("2026-02-01.md")?.kind).toBe("month");
    const both = config("YYYY-MM [W]ww");
    expect(datedReader({ day, week: both, month: both })("2026-02 W06.md")?.kind).toBe("week");
  });

  it("leaves out a kind that is missing or cannot be read back", () => {
    const read = datedReader({ day: config(""), week: null, month: config("[Month]") });
    expect(read("2026-W10.md")).toBeNull();
    expect(read("Month.md")).toBeNull();
    expect(read("2026-03-04.md")?.kind).toBe("day");
  });
});

describe("neighborNote", () => {
  const config = (format: string) => ({ folder: "", format, locale: "de" as const });
  const read = datedReader({
    day: config("YYYY/MM/YYYY-MM-DD"),
    week: config("gggg-[W]ww"),
    month: config("YYYY-MM"),
  });
  const files = [
    "2027-W02.md",
    "2026/12/2026-12-27.md",
    "2026-W53.md",
    "2027-01.md",
    "Note.md",
    "2026/12/2026-12-31.md",
    "2026-W40.md",
    "2027/01/2027-01-05.md",
    "2026-09.md",
  ];
  const day = (at: Date) => ({ kind: "day" as const, day: at });

  it("finds the nearest daily note over the gaps", () => {
    expect(neighborNote(files, day(new Date(2026, 11, 31, 18)), -1, read)).toBe(
      "2026/12/2026-12-27.md",
    );
    expect(neighborNote(files, day(new Date(2026, 11, 31, 18)), 1, read)).toBe(
      "2027/01/2027-01-05.md",
    );
    expect(neighborNote(files, day(new Date(2026, 11, 29)), 1, read)).toBe("2026/12/2026-12-31.md");
  });

  it("finds the nearest note of the same kind", () => {
    expect(neighborNote(files, read("2026-W53.md")!, -1, read)).toBe("2026-W40.md");
    expect(neighborNote(files, read("2026-W53.md")!, 1, read)).toBe("2027-W02.md");
    expect(neighborNote(files, read("2027-01.md")!, -1, read)).toBe("2026-09.md");
  });

  it("is null at the ends", () => {
    expect(neighborNote(files, read("2026-W40.md")!, -1, read)).toBeNull();
    expect(neighborNote(files, read("2027-01.md")!, 1, read)).toBeNull();
    expect(neighborNote(files, day(new Date(2027, 0, 5)), 1, read)).toBeNull();
  });
});
