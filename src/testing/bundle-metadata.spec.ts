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
  windows: {
    nsis: { installerHooks: string };
    wix: { fragmentPaths: string[]; componentGroupRefs: string[] };
  };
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

  // Before #1638 the publisher was derived from the identifier, `dev.nixe.app` (#1782).
  const oldPublisher = json<{ identifier: string }>("src-tauri/tauri.conf.json").identifier.split(
    ".",
  )[1];

  it("keeps the MSI install folder of the releases without a publisher", () => {
    const [path] = bundle.windows.wix.fragmentPaths;
    const fragment = read(`src-tauri/${path}`);
    for (const group of bundle.windows.wix.componentGroupRefs) {
      expect(fragment).toContain(`<ComponentGroup Id="${group}" />`);
    }
    expect(fragment).toContain(`Key="Software\\${oldPublisher}\\Nixe" Name="InstallDir"`);
    expect(fragment).toContain(
      '<SetProperty Id="INSTALLDIR" Value="[NIXE_OLD_INSTALLDIR]" After="AppSearch">',
    );
  });

  it("has setup.exe remove an MSI of those releases unless the install is silent", () => {
    const hooks = read(`src-tauri/${bundle.windows.nsis.installerHooks}`);
    expect(hooks).toContain(`StrCmpS "$R0|$R1" "Nixe|${oldPublisher}"`);
    expect(hooks).toMatch(/\$\{IfNot\} \$\{Silent\}\s+!insertmacro NIXE_REMOVE_OLD_MSI/);
  });

  it("closes a running app before it removes the MSI, which never restarts Windows", () => {
    const hooks = read(`src-tauri/${bundle.windows.nsis.installerHooks}`);
    const check = hooks.indexOf("!insertmacro CheckIfAppIsRunning");
    const uninstall = hooks.indexOf('msiexec.exe" /x $NixeOldMsi /passive /norestart');
    expect(check).toBeGreaterThan(hooks.indexOf("IDCANCEL nixe_msi_cancel"));
    expect(uninstall).toBeGreaterThan(check);
  });

  // Since Tauri 2.13 the macro looks for the full path of the app and writes to $0 to $3.
  it("looks for the running app in the folder of the MSI and keeps no value in $0 to $3 meanwhile", () => {
    const hooks = read(`src-tauri/${bundle.windows.nsis.installerHooks}`);
    expect(hooks).toMatch(/ReadRegStr \$NixeOldMsiApp HKLM ".+\\\$1" "InstallLocation"/);
    expect(hooks).toContain('!insertmacro CheckIfAppIsRunning "$NixeOldMsiApp"');
    const after = hooks.slice(hooks.indexOf("!insertmacro CheckIfAppIsRunning"));
    expect(after.slice(0, after.indexOf("nixe_msi_done:"))).not.toMatch(/\$[0-3]\b/);
  });
});
