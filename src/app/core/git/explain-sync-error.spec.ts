// @vitest-environment jsdom
import "@angular/compiler";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import type { CommandError, CommandErrorCode } from "../i18n/command-error";
import { explainSyncError } from "./git.service";

/** A rejection of a command with a code, as the Rust core sends it (#333). */
function cmdError(
  code: CommandErrorCode,
  params: Record<string, string> = {},
  detail = code,
): CommandError {
  return { code, params, detail };
}

describe("explainSyncError", () => {
  it("names the proxy that did not let the sync through", () => {
    const error = {
      code: "proxy-failed",
      params: { proxy: "http://proxy:8080" },
      detail: "proxy-failed",
    };
    expect(explainSyncError(error)).toBe(
      "The proxy http://proxy:8080 did not let the connection through",
    );
  });

  it("says what happened and what to do, without Git words", () => {
    expect(explainSyncError(cmdError("auth-failed", { host: "github.com" }))).toContain(
      "access token",
    );
    expect(explainSyncError(cmdError("network"))).toContain("could not be reached");
    expect(explainSyncError(cmdError("no-author"))).toContain("name and email");
    expect(explainSyncError(cmdError("no-remote"))).toContain("Connect");
    expect(explainSyncError(cmdError("conflict"))).toContain("two places");
    const generic = explainSyncError(cmdError("unknown", {}, "fatal: object 3f2a is corrupt"));
    expect(generic).not.toContain("fatal");
    expect(generic).toContain("try again");
    expect(explainSyncError("fatal: a plain string")).toContain("try again");
  });
});
