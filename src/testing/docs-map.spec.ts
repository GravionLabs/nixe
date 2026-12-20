import { readdirSync, readFileSync } from "node:fs";
import { posix, resolve } from "node:path";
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

  it("names every screenshot view in the docs index", () => {
    const names = ["views.mjs", "phone-views.mjs"].flatMap((file) =>
      [...read(`scripts/screenshots/${file}`).matchAll(/^ {4}name: "([^"]+)"/gm)].map((m) => m[1]!),
    );
    expect(names).toContain("phone-editor");
    const index = read("docs/README.md");
    expect(names.filter((name) => !index.includes(`\`${name}\``))).toEqual([]);
  });

  it("names every field of AppState in the backend README", () => {
    const state = /^struct AppState \{\r?\n([\s\S]*?)^\}/m.exec(read("src-tauri/src/lib.rs"))?.[1];
    const fields = [...(state ?? "").matchAll(/^ {4}(\w+):/gm)].map((m) => m[1]!);
    expect(fields).toContain("pending_file");
    const readme = read("docs/backend/README.md");
    expect(fields.filter((field) => !readme.includes(`\`${field}\``))).toEqual([]);
  });
});
