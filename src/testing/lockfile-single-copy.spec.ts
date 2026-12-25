import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseAllDocuments } from "yaml";

/**
 * #1938: an update raised @codemirror/view for some CodeMirror packages only. With two copies installed the
 * types of one (EditorView, KeyBinding) do not fit the other, and the build of the frontend stops.
 */
describe("packages the lockfile holds once", () => {
  // pnpm writes several YAML documents: one for the package manager itself, one for the project.
  const packages = parseAllDocuments(readFileSync("pnpm-lock.yaml", "utf8")).flatMap((document) =>
    Object.keys((document.toJS() as { packages?: Record<string, unknown> }).packages ?? {}),
  );

  it.each(["@codemirror/view", "@codemirror/state"])("%s", (name) => {
    const versions = packages
      .filter((key) => key.startsWith(`${name}@`))
      .map((key) => key.slice(name.length + 1));

    // Exactly one: none would mean the lockfile was not read as expected.
    expect(versions).toHaveLength(1);
  });
});
