import { describe, expect, it } from "vitest";

import {
  filterOf,
  moveGraphChoices,
  parseChoice,
  pruneGraphChoices,
  sanitizeGraphChoices,
  savedChoice,
  withoutMissing,
} from "./graph-choices";
import { DEFAULT_FILTER, MAX_DEPTH } from "./graph-core";

describe("parseChoice (#1476)", () => {
  it("reads every field of a valid choice", () => {
    const value = {
      filter: {
        folder: "work",
        hidden: ["Daily"],
        tag: "idea",
        orphans: false,
        minLinks: 2,
        attachments: true,
        unresolved: true,
      },
      colorBy: "tag",
      local: true,
      depth: 3,
    };
    expect(parseChoice(value)).toEqual(value);
  });

  it("ignores a value of an unknown shape", () => {
    for (const value of [null, undefined, 3, "x", [], true]) expect(parseChoice(value)).toEqual({});
  });

  it("drops each wrong field alone and keeps the others", () => {
    expect(
      parseChoice({
        filter: {
          folder: 3,
          hidden: ["Daily", 4, "", "Daily"],
          tag: "idea",
          orphans: "no",
          minLinks: -1,
          attachments: "yes",
          unresolved: true,
          later: "a field of a later version",
        },
        colorBy: "shape",
        local: 1,
        depth: MAX_DEPTH + 1,
        other: true,
      }),
    ).toEqual({ filter: { hidden: ["Daily"], tag: "idea", unresolved: true } });
    expect(parseChoice({ filter: [], depth: 0, colorBy: null })).toEqual({});
    expect(parseChoice({ filter: { minLinks: 1.5 }, depth: 2.5 })).toEqual({});
  });

  it("never reads the search text", () => {
    expect(parseChoice({ filter: { query: "tag:#x" } })).toEqual({});
  });

  it("reads an old choice without min links and hidden folders with their defaults", () => {
    const filter = filterOf(parseChoice({ filter: { folder: "work" } }));
    expect(filter).toEqual({ ...DEFAULT_FILTER, folder: "work" });
    expect(filter.minLinks).toBe(0);
    expect(filter.hidden).toEqual([]);
    expect(filter.orphans).toBeUndefined();
  });
});

describe("savedChoice", () => {
  it("leaves out the search text and the panel and survives JSON", () => {
    const choice = {
      filter: { ...DEFAULT_FILTER, query: "slow", folder: "work" },
      colorBy: null,
      panel: true,
      local: false,
      depth: 2,
    };
    const saved = savedChoice(choice);
    expect(saved).toEqual({
      filter: {
        folder: "work",
        hidden: [],
        tag: "",
        minLinks: 0,
        attachments: false,
        unresolved: false,
      },
      local: false,
      depth: 2,
    });
    expect(parseChoice(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });
});

describe("withoutMissing", () => {
  const filter = { ...DEFAULT_FILTER, folder: "gone", hidden: ["Daily", "old"], tag: "Idea" };

  it("drops the folders and the tag the graph no longer has", () => {
    expect(withoutMissing(filter, ["Daily", "work"], ["other"])).toEqual({
      ...filter,
      folder: "",
      hidden: ["Daily"],
      tag: "",
    });
  });

  it("keeps what is still there, a tag in any spelling of case, and returns the same object", () => {
    const kept = { ...filter, folder: "work", hidden: ["Daily"] };
    expect(withoutMissing(kept, ["Daily", "work"], ["idea"])).toBe(kept);
    expect(withoutMissing(DEFAULT_FILTER, [], [])).toBe(DEFAULT_FILTER);
  });
});

describe("the choices of the vaults", () => {
  it("reads them defensively", () => {
    expect(sanitizeGraphChoices(null)).toEqual({});
    expect(sanitizeGraphChoices([{ local: true }])).toEqual({});
    expect(
      sanitizeGraphChoices({ "/v": { local: true, depth: "2" }, "/w": "nope", "/x": [] }),
    ).toEqual({ "/v": { local: true } });
  });

  it("keeps two vaults apart, prunes the unknown ones and follows a move", () => {
    const choices = { "/v": { local: true }, "/w": { depth: 2 }, "/gone": { depth: 3 } };
    expect(pruneGraphChoices(choices, ["/v", "/w"])).toEqual({
      "/v": { local: true },
      "/w": { depth: 2 },
    });
    expect(moveGraphChoices(choices, "/v", "/u")).toEqual({
      "/u": { local: true },
      "/w": { depth: 2 },
      "/gone": { depth: 3 },
    });
    expect(moveGraphChoices(choices, "/none", "/u")).toBe(choices);
  });
});
