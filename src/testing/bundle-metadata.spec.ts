import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const json = <T = Record<string, unknown>>(path: string) => JSON.parse(read(path)) as T;

interface Bundle {
  shortDescription: string;
  longDescription: string;
  publisher: string;
  copyright: string;
  license: string;
  windows: { nsis: { installerHooks: string } };
}

/** #1638: what the installers and manifests say about the app. */
describe("bundle metadata", () => {
  const { bundle } = json<{ bundle: Bundle }>("src-tauri/tauri.conf.json");
  const cargo = read("src-tauri/Cargo.toml").split("\n[lints")[0];
  const LICENSE = "MIT OR Apache-2.0";

  it("names the publisher and the copyright of the license file", () => {
    expect(bundle.publisher).toBe("GravionLabs");
    expect(bundle.copyright).toBe("Copyright (c) 2026 GravionLabs");
    expect(read("LICENSE-MIT")).toContain(bundle.copyright);
  });

  it("describes the vault app, not the former viewer", () => {
    for (const text of [bundle.shortDescription, bundle.longDescription, cargo]) {
      expect(text).toMatch(/Markdown (notes|files)/);
      expect(text).not.toContain("Markdown viewer");
    }
  });

  it("carries the license in the bundle, the crate and every package", () => {
    expect(bundle.license).toBe(LICENSE);
    expect(cargo).toContain(`\nlicense = "${LICENSE}"\n`);
    for (const path of ["package.json", "extension/package.json", "site/package.json"]) {
      expect(json(path)["license"], path).toBe(LICENSE);
    }
  });

  it("has cargo-deny check the license of the crate itself", () => {
    expect(read("src-tauri/deny.toml")).not.toContain("[licenses.private]");
  });

  it("keeps the NSIS install folder of the releases without a publisher", () => {
    const hooks = read(`src-tauri/${bundle.windows.nsis.installerHooks}`);
    expect(hooks).toContain('ReadRegStr $R8 SHCTX "Software\\nixe\\Nixe" ""');
    expect(hooks).toContain(`WriteRegStr SHCTX "Software\\${bundle.publisher}\\Nixe" "" $R8`);
  });
});
