import { describe, expect, it } from "vitest";
import { maxWorkers } from "./max-workers";

describe("maxWorkers", () => {
  it("uses half the cores, at most 4, outside CI", () => {
    expect(maxWorkers({}, 16)).toBe(4);
    expect(maxWorkers({}, 6)).toBe(3);
    expect(maxWorkers({}, 1)).toBe(1);
  });

  it("keeps the Vitest default in CI", () => {
    expect(maxWorkers({ CI: "true" }, 16)).toBeUndefined();
  });
});
