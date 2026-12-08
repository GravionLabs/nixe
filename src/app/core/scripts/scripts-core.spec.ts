import { readFileSync } from "node:fs";

import { parse } from "yaml";
import { describe, expect, it } from "vitest";

import {
  findSelection,
  replaceSelection,
  touchesScripts,
  isScriptName,
  scriptOfPath,
  scriptTemplate,
  triggerSummary,
} from "./scripts-core";
import { mindMapTemplate } from "./templates/mind-map";

const sel = (text: string, part: string, from = 0) => {
  const start = text.indexOf(part, from);
  return { start, end: start + part.length, text: part };
};

describe("replaceSelection", () => {
  const before = "# Title\n\nold words\n\nend\n";
  const selection = sel(before, "old words");

  it("replaces the unchanged selection", () => {
    expect(replaceSelection(before, selection, before, "new")).toBe("# Title\n\nnew\n\nend\n");
  });

  it("finds it where typing above and below moved it", () => {
    const now = "# A longer title\n\nold words\n\nend, and more\n";
    expect(replaceSelection(before, selection, now, "new")).toBe(
      "# A longer title\n\nnew\n\nend, and more\n",
    );
  });

  it("refuses a changed selection", () => {
    expect(replaceSelection(before, selection, "# Title\n\nold word\n\nend\n", "new")).toBeNull();
  });

  it("takes the selected one of two equal texts while the text before it is as it was", () => {
    const twice = "a x b x c";
    const second = sel(twice, "x", 4);
    expect(replaceSelection(twice, second, "a x b x c!", "y")).toBe("a x b y c!");
  });

  it("refuses when it cannot tell two equal texts apart", () => {
    const twice = "a x b x c";
    expect(findSelection(twice, sel(twice, "x", 4), "! a x b x c !")).toBeNull();
  });

  it("refuses an empty selection", () => {
    expect(findSelection("a", { start: 0, end: 0, text: "" }, "a")).toBeNull();
  });
});

describe("touchesScripts", () => {
  it("knows the paths that change the list", () => {
    expect(touchesScripts(".agents/scripts/a.md")).toBe(true);
    expect(touchesScripts(".agents/scripts")).toBe(true);
    expect(touchesScripts(".agents")).toBe(true);
    expect(touchesScripts(".agents/skills/a.md")).toBe(false);
    expect(touchesScripts("notes/.agents/scripts/a.md")).toBe(false);
  });
});

describe("a new script", () => {
  it("takes the names of the runner only", () => {
    for (const name of ["a", "summarize", "a-1", "1", "x".repeat(64)])
      expect(isScriptName(name), name).toBe(true);
    for (const name of ["", "-a", "A", "a b", "a_b", "a.md", "../a", "ü", "x".repeat(65)])
      expect(isScriptName(name), name).toBe(false);
  });

  it("is written from the template, with a name YAML reads as text", () => {
    for (const name of ["summarize", "123", "true", "null"]) {
      const [, front, prompt] = scriptTemplate(name).split("---\n");
      expect(parse(front!)).toMatchObject({
        name,
        harness: "claude",
        tools: ["Read"],
        output: { target: "show" },
      });
      expect(prompt).toContain("{file}");
    }
  });
});

describe("the mind map template", () => {
  it("is the script the test of the runner reads", () => {
    expect(mindMapTemplate("mind-map")).toBe(
      readFileSync("src-tauri/tests/fixtures/mind-map-script.md", "utf8").replaceAll("\r\n", "\n"),
    );
  });

  it("takes the chosen name, as text for YAML", () => {
    const [, front] = mindMapTemplate("123").split("---\n");
    expect(parse(front!)).toMatchObject({ name: "123" });
  });

  it("names the target file, the block, the links and the rule not to change a note", () => {
    const [, , prompt] = mindMapTemplate("mind-map").split("---\n");
    for (const part of [
      "{topic}",
      "Mind map - <topic>.md",
      "`mindmap`",
      "wikilinks",
      "Never change, rename or delete an existing note",
    ])
      expect(prompt).toContain(part);
  });
});

describe("a script note", () => {
  it("is a Markdown file directly in the scripts folder of the vault", () => {
    expect(scriptOfPath("/v", "/v/.agents/scripts/a.md")).toBe(".agents/scripts/a.md");
    for (const path of ["/v/a.md", "/v/.agents/scripts/b/a.md", "/w/.agents/scripts/a.md"])
      expect(scriptOfPath("/v", path), path).toBeNull();
    expect(scriptOfPath("/v", "/v/.agents/scripts/a.txt")).toBeNull();
    expect(scriptOfPath(null, "/v/.agents/scripts/a.md")).toBeNull();
    expect(scriptOfPath("/v", null)).toBeNull();
  });
});

describe("the trigger summary", () => {
  it("names the watched folder and leaves a schedule to poimen", () => {
    expect(triggerSummary([])).toBeNull();
    expect(triggerSummary([{ watch: "Inbox" }])).toBe("watch: Inbox");
    expect(
      triggerSummary([{ schedule: "0 8 * * 1" }, { schedule: "0 9 * * 1" }, { watch: "In/*.md" }]),
    ).toBe("schedule: runs in poimen, watch: In/*.md");
    expect(triggerSummary(["x"])).toBe('unknown: "x"');
  });
});
