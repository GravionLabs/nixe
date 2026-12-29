import { describe, expect, it } from "vitest";

import { tagName, tagNameFault } from "./tag-name";

describe("tagName", () => {
  it.each([
    ["job", "job"],
    ["  #job/next ", "job/next"],
    ["##job", "#job"],
    [" ", ""],
  ])("reads %j as %j", (typed, name) => {
    expect(tagName(typed)).toBe(name);
  });
});

describe("tagNameFault", () => {
  it.each(["job", "job/next", "Größe", "2024-plan", "a_b", "हिन", "x-/y"])("accepts %s", (name) => {
    expect(tagNameFault(name)).toBeNull();
  });

  it.each([
    ["", "needs a name"],
    ["a b", "no spaces"],
    ["a,b", "cannot contain “,”"],
    ["#a", "cannot contain “#”"],
    ["a😀", "cannot contain “😀”"],
    ["a//b", "between the slashes"],
    ["/a", "between the slashes"],
    ["a/", "between the slashes"],
    ["a-", "does not end"],
    ["2024", "at least one letter"],
    ["1/2_3", "at least one letter"],
  ])("refuses %j", (name, fault) => {
    expect(tagNameFault(name)).toContain(fault);
  });
});
