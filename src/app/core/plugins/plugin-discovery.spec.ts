import { describe, expect, it } from "vitest";

import type { PluginFolder } from "../file/backend";
import { pluginEntry } from "./plugin-discovery";

const folder = (manifest: unknown, over: Partial<PluginFolder> = {}): PluginFolder => ({
  id: "demo",
  manifest: typeof manifest === "string" ? manifest : JSON.stringify(manifest),
  fault: null,
  sha256: "ab12",
  enabled: false,
  changed: false,
  ...over,
});
const MANIFEST = { id: "demo", name: "Demo", version: "1.0.0", minAppVersion: "1.5.0" };

describe("pluginEntry", () => {
  it("takes name and version from a valid manifest and the state from the core", () => {
    const entry = {
      id: "demo",
      name: "Demo",
      version: "1.0.0",
      error: null,
      enabled: false,
      changed: false,
      sha256: "ab12",
    };
    expect(pluginEntry(folder(MANIFEST))).toEqual(entry);
    expect(pluginEntry(folder(MANIFEST, { enabled: true }))).toEqual({ ...entry, enabled: true });
    expect(pluginEntry(folder(MANIFEST, { changed: true }))).toEqual({ ...entry, changed: true });
  });

  it("drops the changed state and the hash of an invalid plugin", () => {
    const entry = pluginEntry(folder({ id: "demo" }, { changed: true }));
    expect(entry).toMatchObject({ changed: false, sha256: null });
  });

  it.each([
    ["text that is no JSON", "{ no", "not valid JSON"],
    ["an empty file", "", "not valid JSON"],
    ["JSON that is no object", "[]", "not a JSON object"],
    ["missing fields", { id: "demo" }, "name, version"],
    ["an empty name", { ...MANIFEST, name: "" }, "name"],
    ["an id with a path", { ...MANIFEST, id: "../demo" }, "id"],
    ["the id of another plugin", { ...MANIFEST, id: "other" }, '"other"'],
  ])("lists %s with its error, never enabled", (_, manifest, error) => {
    const entry = pluginEntry(folder(manifest, { enabled: true }));
    expect(entry).toMatchObject({ id: "demo", name: "demo", enabled: false });
    expect(entry.error).toContain(error);
  });

  it.each([
    ["link", "is a link"],
    ["missing", "no manifest.json"],
    ["unreadable", "cannot be read"],
    ["code", "main.js is missing"],
  ] as const)("lists a folder with the fault %s with its error", (fault, error) => {
    const entry = pluginEntry(folder("", { fault, manifest: null, sha256: null, enabled: true }));
    expect(entry.enabled).toBe(false);
    expect(entry.error).toContain(error);
  });
});
