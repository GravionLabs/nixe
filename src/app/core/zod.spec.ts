import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { z } from "./zod";

/** #1950: under the CSP of the built app the `eval` probe of Zod is a reported violation. */
describe("zod of the app", () => {
  it("builds and parses a schema without a call of Function", () => {
    const made = vi.fn();
    vi.stubGlobal(
      "Function",
      new Proxy(Function, {
        construct: (target, args) => {
          made();
          return Reflect.construct(target, args);
        },
      }),
    );
    try {
      expect(z.object({ a: z.string() }).parse({ a: "x" })).toEqual({ a: "x" });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(z.config().jitless).toBe(true);
    expect(made).not.toHaveBeenCalled();
  });

  it("is what every source file imports", () => {
    const direct = readdirSync("src", { recursive: true, encoding: "utf8" })
      .map((path) => `src/${path.replaceAll("\\", "/")}`)
      .filter((path) => path.endsWith(".ts") && !path.endsWith(".spec.ts"))
      .filter((path) => /from ["']zod["']/.test(readFileSync(path, "utf8")));
    expect(direct).toEqual(["src/app/core/zod.ts"]);
  });
});
