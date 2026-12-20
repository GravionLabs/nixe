import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { PLUGIN_CODE_HANDOVER, PLUGIN_CODE_PARAMETERS } from "./plugin-code";

/** The core wraps `main.js` in `code.rs`; the host calls the result: both must agree (ADR 0023). */
describe("the CommonJS shim of the core and the host", () => {
  const rust = readFileSync("src-tauri/src/plugins/code.rs", "utf8");
  const constant = (name: string) =>
    new RegExp(`const ${name}: &str = "([^"]*)";`).exec(rust)?.[1] ?? null;

  it("have the same parameters in the same order", () => {
    expect(constant("SHIM")).toBe(PLUGIN_CODE_PARAMETERS.join(", "));
  });

  it("hand the code over through the same global function", () => {
    expect(constant("HANDOVER")).toBe(PLUGIN_CODE_HANDOVER);
  });
});
