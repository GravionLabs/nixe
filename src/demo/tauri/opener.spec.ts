import { afterEach, describe, expect, it, vi } from "vitest";

import { openUrl } from "./opener";

describe("demo stand-in of the opener plugin", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("records a URL object as its address", async () => {
    const page: { __demoOpened?: string[] } = {};
    vi.stubGlobal("window", page);

    await openUrl(new URL("https://example.com/a b"), "inAppBrowser");

    expect(page.__demoOpened).toEqual(["https://example.com/a%20b"]);
  });
});
