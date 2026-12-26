// @vitest-environment jsdom
import "@angular/localize/init";
import { readFileSync } from "node:fs";
import mermaid from "mermaid";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MarkdownService } from "./markdown.service";
import { MermaidRenderer } from "./mermaid-renderer";

async function render(markdown: string, dark = false): Promise<HTMLElement> {
  const root = document.createElement("div");
  root.innerHTML = new MarkdownService().render(markdown, {
    filePath: null,
    wikiRoot: null,
    math: false,
    vaultFiles: [],
    bases: false,
  });
  document.body.append(root);
  await new MermaidRenderer().render(root, dark);
  return root;
}

const fence = (source: string): string => ["```mermaid", source, "```"].join("\n");

describe("MermaidRenderer with the Mermaid of the app", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("renders every diagram of fixtures/mermaid.md but the broken one", async () => {
    const root = await render(readFileSync("fixtures/mermaid.md", "utf8"));

    expect(root.querySelectorAll(".mermaid-diagram > svg")).toHaveLength(4);
    expect(root.querySelectorAll(".mermaid-error")).toHaveLength(1);
    expect(root.querySelector("pre.mermaid")).toBeNull();
    // A failed render leaves nothing of Mermaid behind.
    expect(document.body.children).toHaveLength(1);
  });

  it.each([
    [false, "classic"],
    [true, "classic-dark"],
  ])("keeps the look of older versions (dark: %s)", async (dark, theme) => {
    const initialize = vi.spyOn(mermaid, "initialize");

    await render(fence("flowchart LR\n  A --> B"), dark);

    expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ theme, lineHops: false }));
  });

  it.each([
    ["TeX in a label", 'flowchart LR\n  A["$$x^2$$"]'],
    ["the hand-drawn look", "---\nconfig:\n  look: handDrawn\n---\nflowchart LR\n  A --> B"],
  ])("renders %s without a warning of a missing plugin", async (_, source) => {
    const spy = vi.spyOn(mermaid, "render");

    const root = await render(fence(source));

    expect(root.querySelector(".mermaid-diagram > svg")).not.toBeNull();
    const result = (await spy.mock.results[0]!.value) as { warnings: unknown[] };
    expect(result.warnings).toEqual([]);
  });
});
