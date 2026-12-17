// @vitest-environment jsdom
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { expandEmbeds } from "../markdown/embed-expander";
import { createMarkdownRenderer } from "../markdown/markdown-renderer";
import { PluginMarkdown } from "./plugin-markdown";
import { createObsidianApi } from "./obsidian-api";

const TEXT = "# T\n\n```chart\ntype: bar\n```\n\nafter\n\n```js\nx\n```\n";
const source = { path: "/v/Note.md", vaultRoot: "/v", text: TEXT };

/** The parts of the bridge `createObsidianApi` reads at once. */
const stubBridge = () => ({ vault: {}, metadataCache: {}, fileManager: {}, unmapped: vi.fn() });

function render(): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = createMarkdownRenderer({ math: false }).render(TEXT);
  return root;
}

const blockFailed = (name: string): string =>
  `The plugin "${name}" could not show this block. Check the content of the block, or disable the plugin in Settings → Vault → Plugins.`;

/** The error box directly below `parent`: its message and the text under "Details". */
function errorIn(parent: Element | null) {
  const box = parent?.querySelector(":scope > .plugin-error");
  return {
    message: box?.querySelector(":scope > div")?.textContent,
    details: box?.querySelector("details > pre")?.textContent,
  };
}

describe("PluginMarkdown", () => {
  let markdown: PluginMarkdown;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });
  beforeEach(() => {
    TestBed.resetTestingModule();
    markdown = TestBed.inject(PluginMarkdown);
  });

  it("handles a language only while a processor of it is registered", () => {
    const undo = markdown.addCodeBlockProcessor("p", "chart", () => undefined);
    expect([markdown.handles("chart"), markdown.handles("js")]).toEqual([true, false]);
    undo();
    expect(markdown.handles("chart")).toBe(false);
  });

  it("replaces a block of its language with what the processor renders", async () => {
    markdown.addCodeBlockProcessor("p", "chart", (src, el, ctx) => {
      el.textContent = `${src.trim()} in ${ctx.sourcePath}`;
    });
    const root = render();
    await markdown.process(root, source);
    expect(root.querySelector(".plugin-block-chart")?.textContent).toBe("type: bar in Note.md");
    expect(root.querySelector("code.language-chart")).toBeNull();
    expect(root.querySelector("code.language-js")).not.toBeNull();
  });

  it.each([
    ["/v/sub/Note.md", "/v", "sub/Note.md"],
    ["C:\\v\\sub\\Note.md", "C:\\v", "sub/Note.md"],
    ["/elsewhere/Note.md", "/v", "/elsewhere/Note.md"],
    ["/v/Note.md", null, "/v/Note.md"],
  ])("names %s in the vault %s as %s", async (path, vaultRoot, expected) => {
    let sourcePath = "";
    markdown.addPostProcessor("p", (_el, ctx) => {
      sourcePath = ctx.sourcePath;
    });
    await markdown.process(render(), { path, vaultRoot, text: TEXT });
    expect(sourcePath).toBe(expected);
  });

  it("runs a post-processor once for each rendered note", async () => {
    const run = vi.fn();
    markdown.addPostProcessor("p", run);
    const root = render();
    await markdown.process(root, source);
    await markdown.process(render(), source);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[0]?.[0]).toBe(root);
  });

  it("gives the section of a block", async () => {
    let info: unknown;
    markdown.addCodeBlockProcessor("p", "chart", (_s, el, ctx) => {
      info = ctx.getSectionInfo(el);
    });
    await markdown.process(render(), source);
    expect(info).toEqual({ text: TEXT, lineStart: 2, lineEnd: 4 });
  });

  describe("in a note with an embed", () => {
    /** Runs a `chart` processor on note A, which embeds B; gives what it saw by block source. */
    async function charts(a: string, b: string) {
      const md = createMarkdownRenderer({ math: false });
      const root = document.createElement("div");
      root.innerHTML = md.render(a);
      const deps = {
        vaultRoot: "/v",
        vaultFiles: ["A.md", "B.md"],
        read: () => Promise.resolve(b),
        render: (text: string) => md.render(text),
      };
      await expandEmbeds(root, deps, ["A.md"]);
      const seen: Record<string, unknown> = {};
      markdown.addCodeBlockProcessor("p", "chart", (src, el, ctx) => {
        seen[src.trim()] = { path: ctx.sourcePath, info: ctx.getSectionInfo(el) };
      });
      await markdown.process(root, { path: "/v/A.md", vaultRoot: "/v", text: a });
      return seen;
    }

    it("takes the lines of a block from the open note only", async () => {
      const a = "```chart\na\nb\nc\nd\n```\n\n![[B]]\n";
      expect(await charts(a, "x\n\ny\n")).toEqual({
        "a\nb\nc\nd": { path: "A.md", info: { text: a, lineStart: 0, lineEnd: 5 } },
      });
    });

    it("gives a block of the embedded note that note's path and no section", async () => {
      const a = "![[B]]\n\none\n\ntwo\n\n```chart\nhost\n```\n\n```js\nx\n```\n";
      expect(await charts(a, "x\n\ny\n\n```chart\nembedded\n```\n")).toEqual({
        embedded: { path: "B.md", info: null },
        host: { path: "A.md", info: { text: a, lineStart: 6, lineEnd: 8 } },
      });
    });
  });

  it("gives the whole list as the section of a task item", async () => {
    const text = "- [ ] a\n- [ ] b\n\nafter\n";
    const root = document.createElement("div");
    root.innerHTML = createMarkdownRenderer({ math: false }).render(text);
    let info: unknown;
    markdown.addPostProcessor("p", (el, ctx) => {
      info = ctx.getSectionInfo(el.querySelectorAll("li")[0]!);
    });
    await markdown.process(root, { path: "/v/N.md", vaultRoot: "/v", text });
    expect(info).toEqual({ text, lineStart: 0, lineEnd: 1 });
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("no chart");
      },
    ],
    ["rejects", () => Promise.reject(new Error("no chart"))],
  ])("shows the error of a child whose load %s", async (_how, load) => {
    markdown.addCodeBlockProcessor("p", "chart", (_s, _el, ctx) =>
      ctx.addChild({ load, unload: () => undefined }),
    );
    const root = render();
    await markdown.process(root, source);
    await Promise.resolve();
    expect(errorIn(root.querySelector(".plugin-block-chart"))).toEqual({
      message: blockFailed("p"),
      details: "no chart",
    });
  });

  it("loads a child and unloads it on the next render", async () => {
    const child = { load: vi.fn(), unload: vi.fn() };
    markdown.addPostProcessor("p", (_el, ctx) => ctx.addChild(child));
    const root = render();
    await markdown.process(root, source);
    expect(child.load).toHaveBeenCalledOnce();
    expect(child.unload).not.toHaveBeenCalled();
    markdown.clear(root);
    expect(child.unload).toHaveBeenCalledOnce();
  });

  it("shows the error of a throwing processor in place and renders the rest", async () => {
    markdown.addCodeBlockProcessor("p", "chart", () => {
      throw new Error("boom");
    });
    const after = vi.fn();
    markdown.addPostProcessor("q", () => Promise.reject(new Error("late")));
    markdown.addPostProcessor("r", after);
    const root = render();
    await markdown.process(root, source);
    expect(errorIn(root.querySelector(".plugin-block-chart"))).toEqual({
      message: blockFailed("p"),
      details: "boom",
    });
    expect(errorIn(root)).toEqual({
      message:
        'The plugin "q" could not process this note. Reload the note, or disable the plugin in Settings → Vault → Plugins.',
      details: "late",
    });
    // The exception text stays folded away until asked for.
    expect(root.querySelector<HTMLDetailsElement>(".plugin-error details")?.open).toBe(false);
    expect(after).toHaveBeenCalledOnce();
    expect(root.querySelector("h1")).not.toBeNull();
  });

  it("undoing removes the output, unloads the children and the processors", async () => {
    const child = { load: vi.fn(), unload: vi.fn() };
    const undo = markdown.addCodeBlockProcessor("p", "chart", (_s, el, ctx) => {
      el.textContent = "chart";
      ctx.addChild(child);
    });
    const run = vi.fn();
    markdown.addPostProcessor("p", run)();
    const root = render();
    await markdown.process(root, source);
    const version = markdown.version();
    undo();
    expect(root.querySelector(".plugin-block-chart")).toBeNull();
    expect(root.querySelector("code.language-chart")).not.toBeNull();
    expect(child.unload).toHaveBeenCalledOnce();
    expect(markdown.version()).toBeGreaterThan(version);
    await markdown.process(render(), source);
    expect(run).not.toHaveBeenCalled();
  });

  it("restores the block when the same root renders again before the first chain ends", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const post = vi.fn();
    markdown.addCodeBlockProcessor("p", "chart", async (_s, el) => {
      await gate;
      el.textContent = "chart";
    });
    markdown.addPostProcessor("p", post);
    const root = render();
    const first = markdown.process(root, source);
    const second = markdown.process(root, source);
    release();
    await Promise.all([first, second]);
    expect(root.querySelectorAll(".plugin-block-chart")).toHaveLength(1);
    expect(root.querySelector(".plugin-block-chart")?.textContent).toBe("chart");
    expect(post).toHaveBeenCalledOnce();
  });

  it("skips a processor disabled while an earlier one is pending", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const late = vi.fn();
    markdown.addCodeBlockProcessor("p", "chart", () => gate);
    const undoLate = markdown.addPostProcessor("p", late);
    const root = render();
    const done = markdown.process(root, source);
    undoLate();
    release();
    await done;
    expect(late).not.toHaveBeenCalled();
  });

  it("unloads a child added after the plugin was disabled", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const child = { load: vi.fn(), unload: vi.fn() };
    let undo: () => void = () => {};
    undo = markdown.addCodeBlockProcessor("p", "chart", async (_s, _el, ctx) => {
      await gate;
      ctx.addChild(child);
    });
    const done = markdown.process(render(), source);
    undo();
    release();
    await done;
    expect(child.unload).toHaveBeenCalledOnce();
  });

  it.each(["clear", "undo"] as const)(
    "unloads the child of a later processor on %s when an earlier one was disabled while pending",
    async (how) => {
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      const child = { load: vi.fn(), unload: vi.fn() };
      const undoPending = markdown.addPostProcessor("a", () => gate);
      const undoLater = markdown.addPostProcessor("b", (_el, ctx) => ctx.addChild(child));
      const root = render();
      const done = markdown.process(root, source);
      undoPending();
      release();
      await done;
      expect(child.load).toHaveBeenCalledOnce();
      expect(child.unload).not.toHaveBeenCalled();
      if (how === "clear") markdown.clear(root);
      else undoLater();
      expect(child.unload).toHaveBeenCalledOnce();
    },
  );

  it("shows no error of a processor that fails after its output was cleared", async () => {
    let fail: (err: Error) => void = () => {};
    const gate = new Promise<void>((_resolve, reject) => (fail = reject));
    markdown.addPostProcessor("p", () => gate);
    const root = render();
    const done = markdown.process(root, source);
    markdown.clear(root);
    fail(new Error("late"));
    await done;
    expect(root.querySelector(".plugin-error")).toBeNull();
  });

  it("clear unloads the children and puts the block back", async () => {
    const child = { load: vi.fn(), unload: vi.fn() };
    markdown.addCodeBlockProcessor("p", "chart", (_s, _el, ctx) => ctx.addChild(child));
    const root = render();
    await markdown.process(root, source);
    markdown.clear(root);
    expect(child.unload).toHaveBeenCalledOnce();
    expect(root.querySelector("code.language-chart")).not.toBeNull();
  });

  it("orders post-processors by sortOrder", async () => {
    const calls: string[] = [];
    markdown.addPostProcessor("p", () => void calls.push("late"), 10);
    markdown.addPostProcessor("p", () => void calls.push("early"), -1);
    await markdown.process(render(), source);
    expect(calls).toEqual(["early", "late"]);
  });
});

describe("the API of a plugin", () => {
  it("registers through the Plugin class and runs MarkdownRenderChild", () => {
    const bridge = {
      ...stubBridge(),
      addPostProcessor: vi.fn(),
      addCodeBlockProcessor: vi.fn(),
    };
    const api = createObsidianApi(bridge as never);
    const plugin = new api.Plugin(api.app, { id: "p", name: "P", version: "1" }) as unknown as {
      registerMarkdownPostProcessor(f: () => void, order: number): void;
      registerMarkdownCodeBlockProcessor(l: string, f: () => void): void;
    };
    const f = () => {};
    plugin.registerMarkdownPostProcessor(f, 3);
    plugin.registerMarkdownCodeBlockProcessor("chart", f);
    expect(bridge.addPostProcessor).toHaveBeenCalledWith(f, 3);
    expect(bridge.addCodeBlockProcessor).toHaveBeenCalledWith("chart", f, undefined);

    const Child = (api.module as { MarkdownRenderChild: new (el: HTMLElement) => object })
      .MarkdownRenderChild as new (el: HTMLElement) => {
      load(): void;
      unload(): void;
      register(f: () => void): void;
    };
    const child = new Child(document.createElement("div"));
    const undo = vi.fn();
    child.register(undo);
    child.load();
    child.unload();
    expect(undo).toHaveBeenCalledOnce();
    expect(bridge.unmapped).not.toHaveBeenCalled();
  });
});

describe("the helpers of a chart plugin", () => {
  it("maps parseYaml and the element helpers Obsidian Charts calls", () => {
    const api = createObsidianApi(stubBridge() as never);
    const module = api.module as unknown as { parseYaml(text: string): { type: string } };
    expect(module.parseYaml("type: bar\nid: x").type).toBe("bar");
    const el = document.createElement("div") as HTMLElement & {
      createEl(tag: string, o?: unknown): HTMLElement;
    };
    const canvas = el.createEl("canvas", { cls: "chart", attr: { width: 10 } });
    expect(canvas.parentElement).toBe(el);
    expect(canvas.className).toBe("chart");
    expect(canvas.getAttribute("width")).toBe("10");
  });
});

describe("parseFrontMatterEntry and String.contains", () => {
  it("returns the value of a key, null when the front matter or the key is missing", () => {
    const api = createObsidianApi(stubBridge() as never);
    const module = api.module as unknown as {
      parseFrontMatterEntry(fm: unknown, key: string | RegExp): unknown;
    };
    const fm = { "number headings": "first-level 2", empty: undefined };
    expect(module.parseFrontMatterEntry(fm, "number headings")).toBe("first-level 2");
    expect(module.parseFrontMatterEntry(fm, "absent")).toBeNull();
    expect(module.parseFrontMatterEntry(fm, "empty")).toBeNull();
    expect(module.parseFrontMatterEntry(undefined, "number headings")).toBeNull();
    expect(module.parseFrontMatterEntry(null, "number headings")).toBeNull();
  });

  it("takes the value of the first key that matches a RegExp", () => {
    const api = createObsidianApi(stubBridge() as never);
    const module = api.module as unknown as {
      parseFrontMatterEntry(fm: unknown, key: string | RegExp): unknown;
    };
    const fm = { a: 1, "number-headings-max-level": 3, "number-headings-style-level-1": "x" };
    expect(module.parseFrontMatterEntry(fm, /^number-headings-/)).toBe(3);
    expect(module.parseFrontMatterEntry(fm, /^other/)).toBeNull();
  });

  it("adds contains as includes, and never over a member that exists", () => {
    createObsidianApi(stubBridge() as never);
    const contains = (String.prototype as unknown as { contains(s: string): boolean }).contains;
    expect("# 1 A".contains("1 A")).toBe(true);
    expect("# A".contains("B")).toBe(false);
    expect(contains.call("abc", "b")).toBe(true);
    const before = Object.getOwnPropertyDescriptor(String.prototype, "contains");
    createObsidianApi(stubBridge() as never);
    expect(Object.getOwnPropertyDescriptor(String.prototype, "contains")).toEqual(before);
  });
});

describe("the module of a bundled plugin", () => {
  it("lists what plugins import as own properties, as esbuild's import helper copies them", () => {
    const api = createObsidianApi(stubBridge() as never);
    const names = Object.getOwnPropertyNames(api.module);
    for (const name of ["PluginSettingTab", "Modal", "addIcon", "Plugin", "parseYaml"]) {
      expect(names).toContain(name);
    }
    const copy = Object.fromEntries(
      Object.getOwnPropertyNames(api.module).map((n) => [
        n,
        (api.module as Record<string, unknown>)[n],
      ]),
    );
    class Tab extends (copy["PluginSettingTab"] as new () => object) {}
    expect(new Tab()).toBeDefined();
  });

  it("runs the callback of onLayoutReady at once", () => {
    const api = createObsidianApi(stubBridge() as never);
    const run = vi.fn();
    (api.app as { workspace: { onLayoutReady(f: () => void): void } }).workspace.onLayoutReady(run);
    expect(run).toHaveBeenCalledOnce();
  });
});
