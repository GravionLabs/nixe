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
