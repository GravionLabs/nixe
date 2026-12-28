import { describe, expect, it } from "vitest";

import { isNewerVersion, isVersion } from "./release-version";

describe("release versions (#1990)", () => {
  it.each([
    ["1.10.0", "1.9.0"],
    ["1.0.10", "1.0.9"],
    ["2.0.0", "1.99.99"],
    ["1.2.0", "1.2.0-rc011"],
    ["1.2.0-rc001", "1.1.0"],
  ])("takes %s for newer than %s, not the other way round", (newer, older) => {
    expect(isNewerVersion(newer, older)).toBe(true);
    expect(isNewerVersion(older, newer)).toBe(false);
  });

  it.each([
    ["1.2.0", "1.2.0"],
    ["1.2.0-rc002", "1.2.0-rc001"],
    ["1.2.0", ""],
    ["", "1.2.0"],
    ["1.2", "1.1.0"],
    ["1.3.0.1", "1.1.0"],
  ])("does not take %j for newer than %j", (version, than) => {
    expect(isNewerVersion(version, than)).toBe(false);
  });

  it("tells a version from other text", () => {
    expect(["0.0.1", "1.2.0-rc011"].every(isVersion)).toBe(true);
    expect(["", "v1.2.0", "latest", "1.2"].some(isVersion)).toBe(false);
  });
});
