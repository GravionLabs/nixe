import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const locale = resolve(__dirname, "../../../locale");

function ids(file: string): string[] {
  const json = JSON.parse(readFileSync(resolve(locale, file), "utf8")) as {
    translations: Record<string, string>;
  };
  return Object.keys(json.translations);
}

/** `area.name`, `area.sub.name`: dot-separated segments in camelCase, no `-`, `_`, `|` or space. */
const ID = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/u;

describe("message ids", () => {
  it("are dotted camelCase segments (docs/frontend/i18n.md)", () => {
    const source = ids("messages.json");
    expect(source.length).toBeGreaterThan(100);
    expect(source.filter((id) => !ID.test(id))).toEqual([]);
  });

  it("of the German translation exist in the source messages", () => {
    const source = new Set(ids("messages.json"));
    expect(ids("messages.de.json").filter((id) => !source.has(id))).toEqual([]);
  });
});
