import { describe, expect, it } from "vitest";
import { createMarkdownRenderer } from "../markdown-renderer";

const md = createMarkdownRenderer({ math: false });
const render = (src: string, vaultFiles?: string[]) => md.render(src, { vaultFiles });

describe("wikilink plugin", () => {
  it("renders the supported forms", () => {
    const html = render(
      "[[Note]] [[Note|Alias]] [[Note#Head]] [[Note#^b1]] [[folder/Note]] [[Note.md]]",
    );
    expect(html).toContain('<a class="wikilink" data-target="Note" href="#">Note</a>');
    expect(html).toContain('data-target="Note" href="#">Alias</a>');
    expect(html).toContain('data-target="Note#Head"');
    expect(html).toContain('data-target="Note#^b1"');
    expect(html).toContain('data-target="folder/Note"');
    expect(html).toContain('data-target="Note.md"');
  });
  it("marks unresolved and ambiguous targets", () => {
    const html = render("[[Note]] [[Gone]] [[Dup]]", ["Note.md", "a/Dup.md", "b/Dup.md"]);
    expect(html).toContain('class="wikilink" data-target="Note"');
    expect(html).toContain('class="wikilink unresolved" data-target="Gone"');
    expect(html).toContain('class="wikilink unresolved" data-target="Dup"');
  });
  it("resolves links from the rendered note, like the index (#1672)", () => {
    const files = ["Note.md", "a/Twin.md", "b/Twin.md", "a/Note.md"];
    const html = md.render("[[../Note]] [[./Note]] [[Twin]] [[./Gone]]", {
      vaultFiles: files,
      notePath: "a/Here.md",
    });
    expect(html).toContain('class="wikilink" data-target="../Note"');
    expect(html).toContain('class="wikilink" data-target="./Note"');
    expect(html).toContain('class="wikilink" data-target="Twin"');
    expect(html).toContain('class="wikilink unresolved" data-target="./Gone"');
    // Without the note, a relative path and an ambiguous name name nothing.
    const bare = render("[[../Note]] [[Twin]]", files);
    expect(bare).toContain('class="wikilink unresolved" data-target="../Note"');
    expect(bare).toContain('class="wikilink unresolved" data-target="Twin"');
  });
  it("leaves code spans and fences alone", () => {
    expect(render("`[[Note]]`")).not.toContain("wikilink");
    expect(render("```\n[[Note]]\n```")).not.toContain("wikilink");
  });
  it("leaves the Azure DevOps TOC marker alone", () => {
    expect(render("text [[_TOC_]]")).not.toContain("wikilink");
  });
});
