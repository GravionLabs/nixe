import { existsSync, readdirSync, readFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import { markdownLanguage } from "@codemirror/lang-markdown";
import { describe, expect, it } from "vitest";

/** #1389: every Markdown file under `docs/` has a line in the map of `docs/README.md`. */
const docs = resolve(__dirname, "../../docs");

/** The files (paths below `docs/`) that the `## Map` section of the index does not link. */
function unmapped(index: string, files: string[]): string[] {
  const map = /^## Map\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(index)?.[1] ?? "";
  const linked = new Set(
    [...map.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map((m) => posix.normalize(m[1]!)),
  );
  return files.filter((file) => file !== "README.md" && !linked.has(file)).sort();
}

describe("docs map", () => {
  it("reports a file that the map does not link, also one linked only outside the map", () => {
    const index = ["## Map", "- [a](a.md#part)", "- [adr/](adr/)", "## Other", "- [b](b.md)"].join(
      "\n",
    );
    expect(unmapped(index, ["README.md", "a.md", "b.md", "adr/0001-x.md"])).toEqual([
      "adr/0001-x.md",
      "b.md",
    ]);
  });

  it("links every Markdown file under docs/", () => {
    const files = readdirSync(docs, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".md"));
    expect(unmapped(readFileSync(resolve(docs, "README.md"), "utf8"), files)).toEqual([]);
  });
});

/** The anchors GitHub gives the headings of a Markdown text. */
function anchors(markdown: string): Set<string> {
  const found = new Set<string>();
  const seen = new Map<string, number>();
  let fenced = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith("```")) fenced = !fenced;
    const heading = fenced ? undefined : /^#{1,6}\s+(.*)/.exec(line)?.[1];
    if (heading === undefined) continue;
    const slug = heading
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_\- ]/gu, "")
      .replaceAll(" ", "-");
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    found.add(count ? `${slug}-${count}` : slug);
  }
  return found;
}

const read = (path: string) => readFileSync(resolve(__dirname, "../..", path), "utf8");

describe("docs follow the code (#1663)", () => {
  it("builds anchors like GitHub, also for repeated headings and outside code blocks", () => {
    const text = "## The `a.md` [file](x.md)\n```\n# no\n```\n## Twice\n## Twice";
    expect([...anchors(text)]).toEqual(["the-amd-file", "twice", "twice-1"]);
  });

  it("has no broken anchor in a link to a Markdown file", () => {
    const broken = readdirSync(docs, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".md"))
      .flatMap((file) =>
        [...read(`docs/${file}`).matchAll(/\]\(([^)\s:#]+\.md)?#([^)\s<]+)\)/g)]
          .filter(([, target, anchor]) => {
            const path = target ? posix.join("docs", posix.dirname(file), target) : `docs/${file}`;
            return !anchors(read(path)).has(anchor!);
          })
          .map(([link]) => `${file}: ${link}`),
      );
    expect(broken).toEqual([]);
  });

  it("names every screenshot view in the doc of the demo build", () => {
    const names = ["views.mjs", "phone-views.mjs"].flatMap((file) =>
      [...read(`scripts/screenshots/${file}`).matchAll(/^ {4}name: "([^"]+)"/gm)].map((m) => m[1]!),
    );
    expect(names).toContain("phone-editor");
    const doc = read("docs/frontend/demo.md");
    expect(names.filter((name) => !doc.includes(`\`${name}\``))).toEqual([]);
  });

  it("names every field of AppState in the backend README", () => {
    const state = /^struct AppState \{\r?\n([\s\S]*?)^\}/m.exec(read("src-tauri/src/lib.rs"))?.[1];
    const fields = [...(state ?? "").matchAll(/^ {4}(\w+):/gm)].map((m) => m[1]!);
    expect(fields).toContain("pending_file");
    const readme = read("docs/backend/README.md");
    expect(fields.filter((field) => !readme.includes(`\`${field}\``))).toEqual([]);
  });
});

/**
 * The targets of the relative links to Markdown files, without the anchor. A parser finds them, so
 * that a link in a code block or a code span is text.
 */
function markdownTargets(markdown: string): string[] {
  const targets: string[] = [];
  markdownLanguage.parser.parse(markdown).iterate({
    enter: ({ name, from, to, node }) => {
      if (name !== "URL" || !/^(Link|Image|LinkReference)$/.test(node.parent!.name)) return;
      const target = markdown
        .slice(from, to)
        .replace(/^<(.*)>$/, "$1")
        .replace(/#.*$/, "");
      if (target.endsWith(".md") && !/^([a-z][a-z\d+.-]*:|\/\/)/i.test(target))
        targets.push(target);
    },
  });
  return targets;
}

/** `file: target` for every link in `files` (paths below the root) that leads to no file. */
function deadLinks(
  files: string[],
  text: (file: string) => string,
  exists: (path: string) => boolean,
): string[] {
  return files.flatMap((file) =>
    markdownTargets(text(file))
      .filter((target) => {
        const from = target.startsWith("/") ? "." : posix.dirname(file);
        return !exists(posix.join(from, decodeURIComponent(target)));
      })
      .map((target) => `${file}: ${target}`),
  );
}

describe("docs links (#1851)", () => {
  it("names the file and the link of a relative link to a missing Markdown file", () => {
    const text = [
      "[there](b.md) [anchor](b.md#part) [up](../README.md) [root](/README.md)",
      '[gone](gone.md) [part](gone-too.md#part "title") ![image](<no file.md>)',
      "[reference]: sub/gone.md",
    ].join("\n\n");
    const present = ["docs/b.md", "README.md"];
    expect(
      deadLinks(
        ["docs/a.md"],
        () => text,
        (path) => present.includes(path),
      ),
    ).toEqual([
      "docs/a.md: gone.md",
      "docs/a.md: gone-too.md",
      "docs/a.md: no file.md",
      "docs/a.md: sub/gone.md",
    ]);
  });

  it("leaves out links in code, URLs and other files", () => {
    const text = [
      "```md\n[a](fenced.md)\n```",
      "    [a](indented.md)",
      "- item\n\n  ~~~\n  [a](in-list.md)\n  ~~~",
      "`[a](span.md)`",
      "[web](https://example.com/x.md) [protocol](//example.com/x.md) <https://example.com/y.md>",
      "[image](x.png) [anchor](#part)",
    ].join("\n\n");
    expect(markdownTargets(text)).toEqual([]);
  });

  it("has no link to a missing Markdown file", () => {
    const root = resolve(__dirname, "../..");
    const files = [
      ...readdirSync(root).filter((file) => file.endsWith(".md")),
      ...["docs", "skills", "evals"].flatMap((folder) =>
        readdirSync(resolve(root, folder), { recursive: true, encoding: "utf8" })
          .map((file) => `${folder}/${file.replaceAll("\\", "/")}`)
          .filter((file) => file.endsWith(".md") && !file.includes("/node_modules/")),
      ),
    ];
    expect(files).toEqual(
      expect.arrayContaining(["README.md", "docs/README.md", "evals/README.md"]),
    );
    expect(deadLinks(files, read, (path) => existsSync(resolve(root, path)))).toEqual([]);
  });
});
