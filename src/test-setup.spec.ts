import { getTestBed } from "@angular/core/testing";
import { describe, expect, it } from "vitest";

describe("test setup in the node environment", () => {
  it("starts no Angular test environment without a document", () => {
    expect(getTestBed().platform).toBeNull();
  });
});
