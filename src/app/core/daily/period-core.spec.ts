import "@angular/localize/init";
import { describe, expect, it } from "vitest";

import shared from "../../../../src-tauri/tests/fixtures/periodic-notes.json";
import { formatMoment } from "../templates/template-core";
import { firstDay, periodNote } from "./period-core";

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
});
