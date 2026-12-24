import { describe, expect, it, vi } from "vitest";

vi.mock("./instance", () => ({ demo: { backend: { invoke: vi.fn() } } }));

const { convertFileSrc } = await import("./core");

describe("demo convertFileSrc", () => {
  it("serves a file under the asset protocol by default", () => {
    expect(convertFileSrc("/vault/a.png")).toBe("/demo-asset/vault/a.png");
  });

  it("takes the protocol as Tauri's convertFileSrc does", () => {
    expect(convertFileSrc("/plugin.js", "nixe-plugin")).toBe("/demo-nixe-plugin/plugin.js");
  });

  it("puts a slash before a path without one, as the id of a plugin", () => {
    expect(convertFileSrc("number-headings", "nixe-plugin")).toBe(
      "/demo-nixe-plugin/number-headings",
    );
  });
});
