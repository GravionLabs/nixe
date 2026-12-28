import { describe, expect, it } from "vitest";

import { dailyPath, dailyReader } from "./daily-core";

const day = new Date(2026, 2, 2, 14, 7);

describe("dailyPath", () => {
  it("uses YYYY-MM-DD in the vault root by default", () => {
    expect(dailyPath(day, { folder: "", format: "" })).toBe("2026-03-02.md");
  });

  it("puts the note in the folder", () => {
    expect(dailyPath(day, { folder: "/Journal/", format: "YYYY-MM-DD" })).toBe(
      "Journal/2026-03-02.md",
    );
  });

  it("builds nested formats", () => {
    expect(dailyPath(day, { folder: "", format: "YYYY/MM/YYYY-MM-DD" })).toBe(
      "2026/03/2026-03-02.md",
    );
    expect(dailyPath(day, { folder: "Daily", format: "YYYY/MMMM/DD dddd" })).toBe(
      "Daily/2026/March/02 Monday.md",
    );
    expect(dailyPath(day, { folder: "Daily", format: "YYYY\\MM\\DD" })).toBe("Daily/2026/03/02.md");
  });

  it("refuses paths that leave the vault", () => {
    expect(() => dailyPath(day, { folder: "../x", format: "YYYY" })).toThrow(
      "not a path in the vault",
    );
    expect(() => dailyPath(day, { folder: "", format: "YYYY//DD" })).toThrow(
      "not a path in the vault",
    );
  });
});

describe("dailyReader", () => {
  const nested = { folder: "Journal", format: "YYYY/MM/YYYY-MM-DD" };

  it("reads the date of a nested path", () => {
    expect(dailyReader(nested)("Journal/2026/03/2026-03-02.md")).toEqual(new Date(2026, 2, 2));
  });

  it("rejects other folders, names and impossible dates", () => {
    expect(dailyReader(nested)("Other/2026/03/2026-03-02.md")).toBeNull();
    expect(dailyReader(nested)("Journal/2026/03/notes.md")).toBeNull();
    expect(dailyReader(nested)("Journal/2026/02/2026-02-30.md")).toBeNull();
    expect(dailyReader(nested)("Journal/2026/03/2026-03-02.png")).toBeNull();
  });

  it("reads month names and ordinals; other tokens match anything", () => {
    expect(dailyReader({ folder: "", format: "MMMM Do, YYYY" })("March 2nd, 2026.md")).toEqual(
      new Date(2026, 2, 2),
    );
    expect(dailyReader({ folder: "", format: "YYYY-MM-DD dddd" })("2026-03-02 Monday.md")).toEqual(
      new Date(2026, 2, 2),
    );
  });

  it("takes anything for the week, which it does not read", () => {
    const config = { folder: "", format: "YYYY-MM-DD [W]ww" };
    expect(dailyReader(config)("2026-03-02 Wxx.md")).toEqual(new Date(2026, 2, 2));
    expect(dailyReader({ folder: "", format: "gggg-MM-DD" })("2026-03-02.md")).toBeNull();
  });

  it("cannot read a format without year, month and day", () => {
    expect(dailyReader({ folder: "", format: "YYYY-MM" })("2026-03.md")).toBeNull();
  });
});

describe("L and LL formats", () => {
  it.each([
    ["en", "L", "03/02/2026"],
    ["de", "L", "02.03.2026"],
    ["en", "LL", "March 2, 2026"],
    ["de", "LL", "2. März 2026"],
  ] as const)("%s %s: the path of a day is read back", (locale, format, name) => {
    const config = { folder: "", format, locale };
    expect(dailyPath(new Date(2026, 2, 2), config)).toBe(`${name}.md`);
    expect(dailyReader(config)(`${name}.md`)).toEqual(new Date(2026, 2, 2));
  });
});
