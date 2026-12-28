// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { explainSyncError } from "./git.service";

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
});
