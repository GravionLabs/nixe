import { describe, expect, it } from "vitest";

import {
  changed,
  enabledSnippets,
  defaultTextSize,
  detectPlatform,
  overridesCss,
  sanitizeTextSize,
  sanitizeAccent,
  sanitizeFont,
  sanitizeNames,
  isMobileOs,
} from "./appearance-core";

const file = (name: string, css = "", modified = 1) => ({ name, css, modified });

describe("sanitizeAccent", () => {
  it("accepts #rgb and #rrggbb and normalises them", () => {
    expect(sanitizeAccent("#4F46E5")).toBe("#4f46e5");
    expect(sanitizeAccent(" #abc ")).toBe("#aabbcc");
  });

  it("rejects everything else", () => {
    for (const v of ["red", "#12", "#12345g", "#4f46e5;}", "rgb(1,2,3)", 5, null, undefined])
      expect(sanitizeAccent(v)).toBe("");
  });
});

describe("sanitizeFont", () => {
  it("keeps a font list", () => {
    expect(sanitizeFont('  "Inter", sans-serif ')).toBe('"Inter", sans-serif');
  });

  it("drops what could open a new rule or declaration", () => {
    for (const v of ["a;color:red", "a}b{", "a/*", "url(x)", "a\\", "<b>", "x".repeat(300), "", 3])
      expect(sanitizeFont(v)).toBe("");
  });
});

describe("sanitizeNames", () => {
  it("keeps unique non-empty strings", () => {
    expect(sanitizeNames(["a", "a", "", 3, "b"])).toEqual(["a", "b"]);
    expect(sanitizeNames("a")).toEqual([]);
  });
});

describe("overridesCss", () => {
  it("is empty without settings", () => {
    expect(overridesCss("", "", "")).toBe("");
  });

  it("sets the accent and its shades and the fonts", () => {
    const css = overridesCss("#112233", "Inter", "Fira Code, monospace");
    expect(css).toContain("--nixe-accent:#112233");
    expect(css).toContain("--h-primary-600:#112233");
    expect(css).toContain("--nixe-font-text:Inter");
    expect(css).toContain("--nixe-font-mono:Fira Code, monospace");
  });

  it("writes the text size only when it differs from the stylesheet", () => {
    expect(overridesCss("", "", "", 14)).toBe("");
    expect(overridesCss("", "", "", 18)).toBe(":root:root:root{--nixe-note-font-size:18px}");
    expect(overridesCss("", "", "", 99)).toBe(":root:root:root{--nixe-note-font-size:24px}");
  });

  it("removes the reading width only when the limit is off", () => {
    expect(overridesCss("", "", "", 14, false, true)).toBe("");
    const off = ":root:root:root{--nixe-content-width:none}";
    expect(overridesCss("", "", "", 14, false, false)).toBe(off);
    expect(overridesCss("", "", "", 18, false, false)).toBe(
      ":root:root:root{--nixe-note-font-size:18px;--nixe-content-width:none}",
    );
  });

  it("outranks the text size and the reading width of the mobile layout", () => {
    // one class or pseudo-class each, so their number is the specificity
    const rank = (selector: string) => selector.match(/[.:]/g)?.length ?? 0;
    for (const css of [
      overridesCss("", "", "", 22, true),
      overridesCss("", "", "", 17, true, false),
    ]) {
      const selector = css.slice(0, css.indexOf("{"));
      expect(rank(selector)).toBeGreaterThan(rank(":root.nixe-mobile"));
    }
  });

  it("ignores unsafe values", () => {
    expect(overridesCss("red", "a;b", "}")).toBe("");
  });
});

describe("enabledSnippets", () => {
  it("keeps the enabled files in file order and ignores missing names", () => {
    const files = [file("a"), file("b"), file("c")];
    expect(enabledSnippets(files, ["c", "a", "gone"]).map((f) => f.name)).toEqual(["a", "c"]);
  });
});

describe("changed", () => {
  it("detects a different list, time or content", () => {
    expect(changed([file("a")], [file("a")])).toBe(false);
    expect(changed([file("a")], [file("a"), file("b")])).toBe(true);
    expect(changed([file("a")], [file("a", "", 2)])).toBe(true);
    expect(changed([file("a", "x")], [file("a", "y")])).toBe(true);
    expect(changed([file("a")], [file("b")])).toBe(true);
  });
});

describe("text size", () => {
  it("defaults to 14 px on the desktop and 17 px on the phone", () => {
    for (const p of ["windows", "macos", "linux"] as const) {
      expect(defaultTextSize(p)).toBe(14);
    }
    expect(defaultTextSize("ios")).toBe(17);
    expect(defaultTextSize("android")).toBe(17);
  });

  it("writes no rule for the base size of the phone, and treats the desktop default as unset", () => {
    expect(overridesCss("", "", "", 17, true)).toBe("");
    expect(overridesCss("", "", "", 14, true)).toBe("");
    expect(overridesCss("", "", "", 20, true)).toBe(":root:root:root{--nixe-note-font-size:20px}");
    expect(overridesCss("", "", "", 17, false)).toBe(":root:root:root{--nixe-note-font-size:17px}");
  });

  it("detects the platform from the user agent", () => {
    expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
    expect(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)")).toBe("macos");
    expect(detectPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe("ios");
    expect(detectPlatform("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
  });

  it("takes the Android WebView, which names Linux too, for android", () => {
    expect(
      detectPlatform(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UD1A.230803.041; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36",
        5,
      ),
    ).toBe("android");
    expect(detectPlatform("Mozilla/5.0 (X11; Linux x86_64)", 5)).toBe("linux");
  });

  it("isMobileOs is true on iOS and Android only", () => {
    expect(isMobileOs("Mozilla/5.0 (iPhone)")).toBe(true);
    expect(
      isMobileOs(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UD1A.230803.041; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36",
      ),
    ).toBe(true);
    for (const agent of ["Windows NT 10.0", "Macintosh", "X11; Linux x86_64"]) {
      expect(isMobileOs(`Mozilla/5.0 (${agent})`)).toBe(false);
    }
  });

  it("takes a Mac user agent with touch for an iPad", () => {
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
    expect(detectPlatform(mac, 5)).toBe("ios");
    expect(detectPlatform(mac, 0)).toBe("macos");
    expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 10)).toBe("windows");
  });

  it("clamps to 10..24, rounds and falls back for a non-number", () => {
    expect(sanitizeTextSize(5, 14)).toBe(10);
    expect(sanitizeTextSize(30, 14)).toBe(24);
    expect(sanitizeTextSize(15.6, 14)).toBe(16);
    expect(sanitizeTextSize("x", 14)).toBe(14);
    expect(sanitizeTextSize(Number.NaN, 14)).toBe(14);
  });
});
