// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";

import { MarkdownService, type RenderContext } from "./markdown.service";
import { MermaidRenderer } from "./mermaid-renderer";

const svg = vi.hoisted(() => ({ value: "" }));
vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    registerPlugins: vi.fn(() => Promise.resolve()),
    render: vi.fn(() => Promise.resolve({ svg: svg.value })),
  },
}));

const ctx: RenderContext = {
  filePath: null,
  wikiRoot: null,
  math: true,
  vaultFiles: ["Note.md"],
  bases: true,
};

function render(text: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = new MarkdownService().render(text, ctx);
  return root;
}

describe("HTML of a note", () => {
  it.each([
    ["style", "<style>body { display: none }</style>"],
    ["svg style", "<svg><style>body { display: none }</style></svg>"],
    ["form", '<form action="https://example.com"><p>kept</p></form>'],
    ["button", '<button formaction="https://example.com">go</button>'],
    ["map", '<map name="m"><area href="https://example.com" shape="default"></map>'],
    ["area", '<area href="https://example.com" shape="default">'],
    ["input", '<input type="text" value="password">'],
    ["input", '<input type="image" src="https://example.com/a.png">'],
    ["input", "<input>"],
  ])("has no %s element", (name, html) => {
    const root = render(html);
    expect(root.querySelector(name.split(" ").at(-1)!)).toBeNull();
  });

  it("has no attributes that wire elements to a form or an image map", () => {
    const root = render(
      '<img src="a.png" usemap="#m">\n\n<input type="checkbox" form="f" formaction="https://example.com">',
    );
    expect(root.querySelector("[usemap], [form], [formaction]")).toBeNull();
  });

  it.each(["fixed", "absolute", "sticky", "var(--p)"])(
    "cannot take an element out of the note with position: %s",
    (position) => {
      const root = render(`<div style="--p: fixed; position: ${position}; color: red">x</div>`);
      const div = root.querySelector<HTMLElement>("div")!;
      expect(div.style.position).toBe("");
      expect(div.style.color).toBe("red");
    },
  );

  it("keeps a relative position (KaTeX)", () => {
    const root = render('<span style="position: relative; top: 1px">x</span>');
    expect(root.querySelector<HTMLElement>("span")!.style.position).toBe("relative");
  });

  it("drops data attributes written in the note", () => {
    const root = render(
      [
        '<div class="embed-body" data-source-path="/other.md" data-line-offset="3">',
        '<ul><li data-line="0" data-src-line="- [ ] "><input type="checkbox" class="task-list-item-checkbox"></li></ul>',
        "</div>",
        '<div class="embed" data-embed="Note" data-expanded="1"></div>',
        '<div class="base-block" data-base="x" data-base-embed="y"></div>',
        '<a class="wikilink" data-target="Note" data-wikilink="Note" data-tag="t">x</a>',
      ].join("\n"),
    );
    const names = [...root.querySelectorAll("*")].flatMap((el) => el.getAttributeNames());
    expect(names.filter((n) => n.startsWith("data-"))).toEqual([]);
  });

  it("drops a data attribute that an unclosed tag takes from the following text", () => {
    const root = render("<div title='\n\n' data-source-path=/other.md class=embed-body");
    expect(root.querySelector("[data-source-path]")).toBeNull();
  });
});

describe("what the app renders itself", () => {
  it("keeps the attributes of links, tags, callouts, embeds, bases and source lines", () => {
    const root = render(
      [
        "---",
        "tags: [a]",
        'up: "[[Note]]"',
        "done: true",
        "---",
        "[[Note]] #b ![[Note]]",
        "",
        "> [!tip]- Title",
        "> text",
        "",
        "```base",
        "views: []",
        "```",
        "",
        "```mermaid",
        "graph TD;",
        "```",
        "",
        "![[x.base]]",
      ].join("\n"),
    );
    for (const selector of [
      '.property[data-type="checkbox"] input[type="checkbox"][checked]',
      'a.wikilink[data-wikilink="Note"]',
      'a.tag[data-tag="a"]',
      'a.tag[data-tag="b"]',
      'a.wikilink[data-target="Note"]',
      '.embed[data-embed="Note"] > .embed-body',
      '.callout[data-callout="tip"][data-callout-fold="-"][data-line]',
      ".base-block[data-base][data-line]",
      ".base-block[data-base-embed]",
      "pre.mermaid[data-line]",
      "p[data-line]",
    ]) {
      expect(root.querySelector(selector), selector).not.toBeNull();
    }
  });

  it("keeps task checkboxes with the line of their item", () => {
    const root = render("- [ ] a\n- [x] b");
    const boxes = root.querySelectorAll('li[data-line] input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    expect(boxes[0]!.hasAttribute("disabled")).toBe(true);
  });

  it("keeps the math of KaTeX", () => {
    const root = render("$$\n\\sqrt{x^2} + \\raisebox{1em}{y}\n$$");
    expect(root.querySelector("annotation")).not.toBeNull();
    expect(root.querySelector(".katex-html [style]")).not.toBeNull();
    expect(root.querySelector(".katex svg path")).not.toBeNull();
  });
});

describe("a Mermaid diagram", () => {
  it("has no forms, inputs, image maps or attributes of the app", async () => {
    svg.value = [
      '<svg xmlns="http://www.w3.org/2000/svg"><style>.a{fill:red}</style><g data-id="n"><foreignObject>',
      '<div xmlns="http://www.w3.org/1999/xhtml" class="embed-body" data-source-path="/other.md">',
      '<form action="https://example.com"><button>b</button></form><map><area></area></map>',
      '<ul><li data-line="0"><input type="checkbox" class="task-list-item-checkbox"></input></li></ul>',
      "</div></foreignObject></g></svg>",
    ].join("");
    const root = document.createElement("div");
    root.innerHTML = '<pre class="mermaid" data-line="4">graph TD;</pre>';
    document.body.append(root);
    await new MermaidRenderer().render(root, false);

    const figure = root.querySelector<HTMLElement>(".mermaid-diagram")!;
    expect(figure.dataset["line"]).toBe("4");
    expect(figure.querySelector("form, button, map, area, input")).toBeNull();
    expect(figure.querySelector("[data-source-path], [data-line]")).toBeNull();
    expect(figure.querySelector("style")).not.toBeNull();
    expect(figure.querySelector('[data-id="n"]')).not.toBeNull();
    root.remove();
  });
});

describe("asset addresses written into a note", () => {
  beforeAll(() => {
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
    };
  });

  const unc = "%5C%3F%3F%5CUNC%5Chost%5Cshare%5Ca.png";

  it.each([
    `<img src="http://asset.localhost/${unc}">`,
    `<img src="HTTPS://ASSET.localhost./${unc}">`,
    `<img src="//%61sset.localhost/${unc}">`,
    `<img src="asset://localhost/${unc}">`,
    `<img src="a.png" srcset="https://example.com/a.png 1x, http://asset.localhost/${unc} 2x">`,
    `<picture><source srcset="http://asset.localhost/${unc}"><img src="a.png"></picture>`,
    `<video poster="http://asset.localhost/${unc}"></video>`,
    `<svg><image href="http://asset.localhost/${unc}"></image></svg>`,
    `<div style="background: url(http://asset.localhost/${unc})">x</div>`,
    `<div style="background: url('asset://localhost/${unc}')">x</div>`,
    `<div style="background: u\\72l(http://\\61sset.localhost/${unc})">x</div>`,
    `<div style="background-image: image-set('http://%61sset.localhost/${unc}' 1x)">x</div>`,
    `<svg><rect fill="url(http://asset.localhost/${unc})"></rect></svg>`,
  ])("are dropped: %s", (html) => {
    const rendered = render(html).innerHTML.toLowerCase();
    expect(rendered).not.toContain("host%5cshare");
  });

  it("keeps the addresses the app makes and ordinary ones", () => {
    const service = new MarkdownService();
    const root = document.createElement("div");
    root.innerHTML = service.render(
      '![a](img/a.png)\n\n<img src="https://example.com/b.png">\n\n<span style="height: 1em">x</span>',
      { ...ctx, filePath: "/v/n.md" },
    );
    const [own, remote] = Array.from(root.querySelectorAll("img"));
    expect(own!.getAttribute("src")).toContain("img%2Fa.png");
    expect(remote!.getAttribute("src")).toBe("https://example.com/b.png");
    expect(root.querySelector("span[style]")).not.toBeNull();
  });

  it("loads no image from an NT name", () => {
    const root = document.createElement("div");
    root.innerHTML = new MarkdownService().render(
      "![a](%5C%3F%3F%5CUNC%5Chost%5Cshare%5Ca.png)\n\n![b](/%3F%3F/UNC/host/share/a.png)",
      { ...ctx, filePath: "/v/n.md", wikiRoot: "/v" },
    );
    expect(root.innerHTML).not.toContain("asset:");
  });
});

describe("images that the index resolves vault-wide", () => {
  const vaultFiles = ["pics/img.png", "notes/own.png", "pics/own.png", "a/two.png", "b/two.png"];

  function sources(text: string, context: Partial<RenderContext> = {}): string[] {
    const root = document.createElement("div");
    root.innerHTML = new MarkdownService().render(text, {
      ...ctx,
      filePath: "/v/notes/n.md",
      wikiRoot: "/v",
      vaultRoot: "/v",
      vaultFiles,
      ...context,
    });
    return Array.from(root.querySelectorAll("img"), (i) =>
      decodeURIComponent(i.getAttribute("src")!.replace("asset://localhost/", "")),
    );
  }

  it("shows an image of another folder, a file of the own folder first", () => {
    expect(sources('![i](img.png)\n\n<img src="img.png">\n\n![o](own.png)')).toEqual([
      "/v/pics/img.png",
      "/v/pics/img.png",
      "/v/notes/own.png",
    ]);
  });

  it("shows the image of the own folder, not the one of that name at the vault root", () => {
    const vaultFiles = ["img.png", "notes/img.png"];
    expect(sources("![i](img.png)", { vaultFiles })).toEqual(["/v/notes/img.png"]);
  });

  it("keeps the own folder for an ambiguous or missing name", () => {
    expect(sources("![a](two.png)\n\n![b](gone.png)\n\n![c](../../out.png)")).toEqual([
      "/v/notes/two.png",
      "/v/notes/gone.png",
      "/out.png",
    ]);
  });

  it("takes a file below a nested wiki root before the vault", () => {
    expect(sources("![a](/own.png)\n\n![b](/img.png)", { wikiRoot: "/v/notes" })).toEqual([
      "/v/notes/own.png",
      "/v/pics/img.png",
    ]);
  });

  it("searches nothing for a note outside the vault", () => {
    expect(sources("![i](img.png)", { filePath: "/w/n.md", wikiRoot: null })).toEqual([
      "/w/img.png",
    ]);
  });
});

describe("HTML written outside a note", () => {
  const outside = { filePath: "/v/notes/n.md", wikiRoot: "/v", vaultRoot: "/v", vaultFiles: [] };

  function clean(html: string): HTMLElement {
    const root = document.createElement("div");
    root.innerHTML = new MarkdownService().sanitizeHtml(html, outside);
    return root;
  }

  it("keeps what formats a text, without reading Markdown", () => {
    expect(clean('<b>bold</b> *plain* <span style="color: red">x</span>').innerHTML).toBe(
      '<b>bold</b> *plain* <span style="color: red">x</span>',
    );
  });

  it.each([
    ["script", "<script>alert(1)</script>"],
    ["script", "<svg><script>alert(1)</script></svg>"],
    ["style", "<style>body { display: none }</style>x"],
    ["form", '<form action="https://example.com">x</form>'],
    ["button", '<button formaction="https://example.com">x</button>'],
    ["input", '<input type="text">'],
    ["input", '<input type="submit">'],
    ["input", "<input>"],
    ["iframe", '<iframe src="https://example.com"></iframe>'],
    ["[onclick]", '<b onclick="alert(1)">x</b>'],
    ["[onerror]", '<img src="x" onerror="alert(1)">'],
    ["[onload]", '<svg onload="alert(1)"></svg>'],
    ["[href]", '<a href="javascript:alert(1)">x</a>'],
    ["[href]", '<a href=" java&#10;script:alert(1)">x</a>'],
    ["[data-tag]", '<a data-tag="x">x</a>'],
    ["[data-target]", '<a class="wikilink" data-target="Secret">x</a>'],
    ["[data-source-path]", '<p data-source-path="/v/a.md" data-line="1">x</p>'],
    ["[data-base]", '<div class="base-block" data-base="views">x</div>'],
  ])("has no %s: %s", (selector, html) => {
    expect(clean(html).querySelector(selector)).toBeNull();
  });

  it("keeps a checkbox", () => {
    expect(clean('<input type="checkbox" checked>').querySelector("input")).not.toBeNull();
  });

  it.each([
    ["fixed", ""],
    ["absolute", ""],
    ["sticky", ""],
    ["static", "static"],
    ["relative", "relative"],
  ])("turns position: %s into '%s'", (position, kept) => {
    const el = clean(`<div style="position: ${position}">x</div>`).querySelector("div")!;
    expect(el.style.position).toBe(kept);
  });

  it("forgets its context, also after an error", () => {
    const service = new MarkdownService();
    const failing = {
      ...outside,
      get filePath(): string {
        throw new Error("no path");
      },
    };
    expect(() => service.sanitizeHtml('<img src="a.png">', failing)).toThrow("no path");
    // Without a context an image keeps its address: the render after it has to set its own.
    expect((service as unknown as { current: unknown }).current).toBeNull();
    service.sanitizeHtml('<img src="a.png">', outside);
    expect((service as unknown as { current: unknown }).current).toBeNull();
  });
});
