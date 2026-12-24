import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { SCRIPT_REASON_CODES, scriptReasonText } from "./script-reason";
import { reason } from "./scripts.testing";

describe("scriptReasonText", () => {
  it("covers every code of the Rust core and no other", () => {
    const source = readFileSync("src-tauri/src/scripts/reason.rs", "utf8");
    const rust = [...source.matchAll(/ReasonCode::\w+ => "([a-z-]+)",/g)].map((m) => m[1]);
    expect(rust.length).toBeGreaterThan(0);
    expect(new Set(SCRIPT_REASON_CODES)).toEqual(new Set(rust));
  });

  it("has a text for every code", () => {
    for (const code of SCRIPT_REASON_CODES) {
      expect(scriptReasonText(reason(code, {}, "raw")).length, code).toBeGreaterThan(0);
    }
  });

  it("puts the parameters into the text", () => {
    expect(scriptReasonText(reason("program-missing", { program: "claude" }))).toContain("claude");
    expect(scriptReasonText(reason("tools-need-grant", { tools: "Bash, WebFetch" }))).toContain(
      "Bash, WebFetch",
    );
    expect(scriptReasonText(reason("daily-limit", { limit: "24" }))).toContain("24");
  });

  it("builds the text of a failed run from its cause", () => {
    const cause = reason("file-gone", { file: "Inbox/a.md" }, "raw cause");
    expect(scriptReasonText({ ...reason("run-failed", {}, "raw"), cause })).toBe(
      "the run failed: Inbox/a.md is gone",
    );
  });

  it("shows the English text of the core for a code it does not know", () => {
    for (const code of ["from-a-newer-core", "toString", "other"]) {
      expect(scriptReasonText(reason(code, {}, "the text of the core")), code).toBe(
        "the text of the core",
      );
    }
  });
});
