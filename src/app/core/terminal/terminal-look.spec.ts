// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { terminalLook } from "./terminal-look";

const root = document.documentElement;

describe("terminalLook", () => {
  afterEach(() => root.removeAttribute("style"));

  it("resolves the variables to the values xterm gets", () => {
    root.style.setProperty("--nixe-font-mono", " Fira Code, monospace ");
    root.style.setProperty("--nixe-term-bg", "#010203");
    root.style.setProperty("--nixe-term-selection-bg", "#040506");
    root.style.setProperty("--nixe-term-ansi-0", "#000001");
    root.style.setProperty("--nixe-term-ansi-15", "#000015");
    const { fontFamily, theme } = terminalLook();
    expect(fontFamily).toBe("Fira Code, monospace");
    expect(theme).toMatchObject({
      background: "#010203",
      selectionBackground: "#040506",
      black: "#000001",
      brightWhite: "#000015",
    });
  });

  it("leaves xterm's defaults for variables that are not set", () => {
    const { fontFamily, theme } = terminalLook();
    expect(fontFamily).toBe("monospace");
    expect(Object.values(theme!).filter(Boolean)).toEqual([]);
  });

  it("finds every colour of both schemes in styles.scss", () => {
    const scss = readFileSync(resolve(__dirname, "../../../styles.scss"), "utf8");
    const names = ["bg", "fg", "cursor", "selection-bg", "selection-fg"].concat(
      Array.from({ length: 16 }, (_, i) => `ansi-${i}`),
    );
    for (const selector of [":root", ".app-dark"]) {
      const block = [...scss.matchAll(/^(:root|\.app-dark) \{\n([^}]*)\}/gm)].find(
        ([, s, body]) => s === selector && body.includes("--nixe-term-bg"),
      )?.[2];
      for (const name of names) expect(block, selector).toContain(`--nixe-term-${name}: #`);
    }
  });
});
