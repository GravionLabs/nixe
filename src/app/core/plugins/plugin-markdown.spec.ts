// @vitest-environment jsdom
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createMarkdownRenderer } from "../markdown/markdown-renderer";
import { PluginMarkdown } from "./plugin-markdown";
import { createObsidianApi } from "./obsidian-api";

const TEXT = "# T\n\n```chart\ntype: bar\n```\n\nafter\n\n```js\nx\n```\n";
const source = { sourcePath: "Note.md", text: TEXT };

function render(): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = createMarkdownRenderer({ math: false }).render(TEXT);
  return root;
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
    expect(root.querySelector(".plugin-block-chart .plugin-error")?.textContent).toBe(
      "Plugin p: boom",
    );
    expect(root.querySelector(":scope > .plugin-error")?.textContent).toBe("Plugin q: late");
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
      addPostProcessor: vi.fn(),
      addCodeBlockProcessor: vi.fn(),
      unmapped: vi.fn(),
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
