// @vitest-environment jsdom
import { clearTranslations, loadTranslations } from "@angular/localize";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { parseTranslations } from "../i18n/language";
import { decorateCodeBlocks, handleCopyClick } from "./code-blocks";
import { expandEmbeds } from "./embed-expander";
import { decorateImages } from "./image-zoom";

/** The chrome inside rendered notes with the real German translation file (docs/frontend/i18n.md). */
describe("the chrome of rendered notes in German", () => {
  beforeAll(() => {
    const file = resolve(__dirname, "../../../locale/messages.de.json");
    const translations = parseTranslations(JSON.parse(readFileSync(file, "utf8")));
    if (translations === null) throw new Error("messages.de.json has no translations");
    loadTranslations(translations);
  });

  afterAll(() => clearTranslations());

  it("labels the copy button of a code block and its result", async () => {
    const root = document.createElement("div");
    root.innerHTML = '<pre><code class="language-ts">let a = 1;</code></pre>';
    decorateCodeBlocks(root);
    const button = root.querySelector<HTMLButtonElement>("button")!;
    expect(button.textContent).toBe("Kopieren");
    expect(button.title).toBe("Quelltext kopieren");
    expect(button.getAttribute("aria-label")).toBe("Quelltext kopieren");

    await handleCopyClick(button, () => Promise.resolve());
    expect(button.textContent).toBe("Kopiert");
    await handleCopyClick(button, () => Promise.reject(new Error("denied")));
    expect(button.textContent).toBe("Fehlgeschlagen");
  });

  it("labels a zoomable image", () => {
    const root = document.createElement("div");
    root.innerHTML = '<img alt="Karte" src="a.png"><img src="b.png">';
    decorateImages(root);
    const [named, bare] = Array.from(root.querySelectorAll("img"));
    expect(named!.getAttribute("aria-label")).toBe("Bild öffnen: Karte");
    expect(bare!.getAttribute("aria-label")).toBe("Bild öffnen");
  });

  it("writes the placeholder of an embed in German", async () => {
    const root = document.createElement("div");
    root.innerHTML = '<div class="embed" data-embed="Missing"><div class="embed-body"></div></div>';
    await expandEmbeds(
      root,
      { vaultRoot: "/v", vaultFiles: [], read: () => Promise.resolve(""), render: (t) => t },
      ["a.md"],
    );
    expect(root.querySelector(".embed-body")?.textContent).toBe("Notiz nicht gefunden: Missing");
  });
});
