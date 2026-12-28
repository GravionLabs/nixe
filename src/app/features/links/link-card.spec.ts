import { describe, expect, it } from "vitest";

import { displayDate } from "../../core/date";
import {
  archiveBadges,
  withoutStoredDone,
  coverSource,
  faviconAddress,
  imageFilePath,
  linkHost,
  savedDate,
  screenshotPath,
  withStates,
} from "./link-card";
import type { LinkItem } from "../../core/links/link-list";

const link = (change: Partial<LinkItem> = {}): LinkItem => ({
  path: "Links/Recipes/Soup.md",
  title: "Soup",
  site: "",
  description: "",
  tags: [],
  saved: "",
  status: "unread",
  pinned: false,
  url: "https://www.example.com:8080/soup",
  collection: "Recipes",
  cover: null,
  favicon: null,
  archive: [],
  ...change,
});

describe("coverSource", () => {
  const none = new Set<string>();

  it("takes the image, else the screenshot, else nothing", () => {
    expect(coverSource("image", "shot", none)).toBe("image");
    expect(coverSource(null, "shot", none)).toBe("shot");
    expect(coverSource(null, null, none)).toBeNull();
  });

  it("passes over what could not be loaded", () => {
    expect(coverSource("image", "shot", new Set(["image"]))).toBe("shot");
    expect(coverSource("image", "shot", new Set(["image", "shot"]))).toBeNull();
    expect(coverSource("image", null, new Set(["image"]))).toBeNull();
  });
});

describe("screenshotPath", () => {
  it("is the PNG of the archive next to the note", () => {
    const archive = [".archive/Soup.html", ".archive/Soup.png"];
    expect(screenshotPath(link({ archive }))).toBe("Links/Recipes/.archive/Soup.png");
    expect(screenshotPath(link({ path: "Soup.md", archive }))).toBe(".archive/Soup.png");
  });

  it("is null without a PNG in the archive folder", () => {
    expect(screenshotPath(link())).toBeNull();
    for (const name of ["Soup.png", ".archive/../x.png", ".archive/a/x.png", "/etc/x.png"])
      expect(screenshotPath(link({ archive: [name] }))).toBeNull();
  });
});

describe("archiveBadges", () => {
  it("lists the formats the note has in a fixed order", () => {
    const archive = [".archive/Soup.pdf", ".archive/Soup.png", ".archive/Soup.html"];
    expect(archiveBadges(link({ archive }), true)).toEqual([
      { format: "reader", label: "Reader", file: null, state: "done", reason: "" },
      { format: "html", label: "HTML", file: ".archive/Soup.html", state: "done", reason: "" },
      {
        format: "screenshot",
        label: "Screenshot",
        file: ".archive/Soup.png",
        state: "done",
        reason: "",
      },
      { format: "pdf", label: "PDF", file: ".archive/Soup.pdf", state: "done", reason: "" },
    ]);
  });

  it("shows an image that was the page as Image, not as Screenshot", () => {
    const archive = [".archive/Photo.file.png"];
    expect(archiveBadges(link({ archive }), false)).toEqual([
      {
        format: "image",
        label: "Image",
        file: ".archive/Photo.file.png",
        state: "done",
        reason: "",
      },
    ]);
    expect(screenshotPath(link({ archive }))).toBeNull();
    expect(imageFilePath(link({ archive }))).toBe("Links/Recipes/.archive/Photo.file.png");
    expect(imageFilePath(link({ path: "Photo.md", archive: [".archive/Photo.file.webp"] }))).toBe(
      ".archive/Photo.file.webp",
    );
    expect(imageFilePath(link({ archive: [".archive/a/x.file.png"] }))).toBeNull();
    expect(imageFilePath(link())).toBeNull();
  });

  it("shows a PDF that was the page as PDF", () => {
    expect(archiveBadges(link({ archive: [".archive/Doc.pdf"] }), false)).toEqual([
      { format: "pdf", label: "PDF", file: ".archive/Doc.pdf", state: "done", reason: "" },
    ]);
  });

  it("has none without reader text and archive files", () => {
    expect(archiveBadges(link(), false)).toEqual([]);
    expect(archiveBadges(link({ archive: ["run.sh", ".archive/run.sh"] }), false)).toEqual([]);
  });

  it("has only the reader badge for a note without archive files", () => {
    expect(archiveBadges(link(), true).map((b) => b.format)).toEqual(["reader"]);
  });
});

describe("linkHost and faviconAddress", () => {
  it("names the host without www and falls back to its favicon.ico", () => {
    expect(linkHost(link())).toBe("example.com:8080");
    expect(faviconAddress(link())).toBe("https://www.example.com:8080/favicon.ico");
    expect(faviconAddress(link({ url: "http://example.org/a" }))).toBe(
      "https://example.org/favicon.ico",
    );
  });

  it("prefers the favicon of the note", () => {
    const favicon = "https://cdn.example.com/i.png";
    expect(faviconAddress(link({ favicon }))).toBe(favicon);
  });

  it("has neither without an address that can be read", () => {
    for (const url of [null, "https://[nope"]) {
      expect(linkHost(link({ url }))).toBe("");
      expect(faviconAddress(link({ url }))).toBeNull();
    }
  });
});

describe("savedDate", () => {
  it("shows the day in the date format of the app", () => {
    expect(savedDate("2026-11-20")).toBe(displayDate(new Date(2026, 10, 20)));
    const saved = "2026-11-20T09:30:00+01:00";
    expect(savedDate(saved)).toBe(displayDate(new Date(saved)));
  });

  it("keeps a value that is no date", () => {
    expect(savedDate("yesterday")).toBe("yesterday");
    expect(savedDate("")).toBe("");
  });
});

describe("archiveBadges with the archive states", () => {
  it("shows a queued format muted and an unavailable one with its reason", () => {
    const badges = archiveBadges(link({ archive: [".archive/Soup.html"] }), false, {
      html: { state: "queued" },
      screenshot: { state: "queued" },
      pdf: { state: "unavailable", reason: "no renderer" },
    });
    expect(badges.map(({ format, state, reason, file }) => [format, state, reason, file])).toEqual([
      ["html", "done", "", ".archive/Soup.html"],
      ["screenshot", "queued", "", null],
      ["pdf", "unavailable", "no renderer", null],
    ]);
  });

  it("turns into the normal badge once the file is there", () => {
    const states = { pdf: { state: "done" } } as const;
    // The list learns of the file after the watcher's debounce; the badge does not vanish meanwhile.
    expect(archiveBadges(link(), false, states)).toMatchObject([
      { format: "pdf", state: "queued", file: null },
    ]);
    const [pdf] = archiveBadges(link({ archive: [".archive/Soup.pdf"] }), false, states);
    expect(pdf).toMatchObject({ format: "pdf", state: "done", file: ".archive/Soup.pdf" });
  });
});

describe("withStates", () => {
  it("replaces the formats of one note and keeps the others", () => {
    const before = new Map([["A.md", { pdf: { state: "queued" } as const }]]);
    const after = withStates(before, "B.md", { html: { state: "queued" } });
    expect([...after.keys()]).toEqual(["A.md", "B.md"]);
    expect(before.size).toBe(1);
  });
});

describe("withoutStoredDone", () => {
  it("drops the done formats that are not kept and the notes left empty", () => {
    const all = new Map([
      ["A.md", { pdf: { state: "done" }, html: { state: "queued" } }],
      ["B.md", { pdf: { state: "done" } }],
    ] as const);
    const kept = withoutStoredDone(all, (note, format) => note === "B.md" && format === "pdf");
    expect([...kept]).toEqual([
      ["A.md", { html: { state: "queued" } }],
      ["B.md", { pdf: { state: "done" } }],
    ]);
    expect([...withoutStoredDone(all, () => false).keys()]).toEqual(["A.md"]);
  });
});
