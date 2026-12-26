// Writes the third-party notices (license and copyright per package) of the npm and cargo dependencies that the
// app ships, for Settings → About → Licenses (#1662). `pnpm build` runs it; the build copies the file into the
// frontend (`angular.json`).
//
// npm: the production dependencies of the app (`pnpm licenses list`). cargo: what the crate links on any target
// (normal dependencies; no build or dev dependencies). Copyright lines come from the license files of the packages.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export interface Package {
  source: "npm" | "cargo";
  name: string;
  version: string;
  license: string;
  authors: string;
  /** The texts of the license and notice files of the package. */
  texts: string[];
}

const root = resolve(import.meta.dirname, "..");
const OUTPUT = resolve(root, "src/third-party-notices/third-party-notices.txt");

const LICENSE_NAME = /^(licen[cs]es?|copying|notice|copyright|unlicense)([-._].*)?$/i;
const CODE = /\.(m?[jt]s|cjs|cts|json|rs|map)$/i;

/** License files that a package holds below its root: bundled assets and vendored C sources. */
export const EXTRA_FILES: Record<string, string[]> = {
  "pdfjs-dist": [
    "cmaps/LICENSE",
    "standard_fonts/LICENSE_FOXIT",
    "standard_fonts/LICENSE_LIBERATION",
    "wasm/LICENSE_JBIG2",
    "wasm/LICENSE_OPENJPEG",
    "wasm/LICENSE_PDFJS_JBIG2",
    "wasm/LICENSE_PDFJS_OPENJPEG",
  ],
  "libgit2-sys": ["libgit2/COPYING"],
  "openssl-src": ["openssl/LICENSE.txt"],
  "libdbus-sys": ["vendor/dbus/COPYING"],
  ring: ["third_party/fiat/LICENSE"],
  "regex-syntax": ["src/unicode_tables/LICENSE-UNICODE"],
  // Mermaid lists the code bundled into its packages (MathJax among it) in a file of its own.
  mermaid: ["THIRD_PARTY_NOTICES"],
  "@mermaid-js/core": ["THIRD_PARTY_NOTICES"],
  "@mermaid-js/diagram-sankey": ["THIRD_PARTY_NOTICES"],
  "@mermaid-js/diagram-treemap": ["THIRD_PARTY_NOTICES"],
  "@mermaid-js/diagram-venn": ["THIRD_PARTY_NOTICES"],
  "@mermaid-js/diagram-zenuml": ["THIRD_PARTY_NOTICES"],
  "@mermaid-js/plugin-hand-drawn": ["THIRD_PARTY_NOTICES"],
  "@mermaid-js/plugin-math": ["THIRD_PARTY_NOTICES"],
};

/** The licenses whose text covers a package without a license file; for "A OR B" the first of them is taken. */
const STANDARD = ["MIT", "Apache-2.0", "BSD-3-Clause", "BSL-1.0", "MPL-2.0"];

/** Build dependencies whose sources end up in the app: `openssl-src` is the vendored OpenSSL. */
const LINKED_BUILD_DEPENDENCIES = ["openssl-src"];

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n?/g, "\n").trim();

/** The texts of the license files of the package in `dir`, and of `extra` paths below it. */
export function licenseTexts(dir: string, extra: readonly string[] = []): string[] {
  const own = readdirSync(dir)
    .filter((name) => LICENSE_NAME.test(name) && !CODE.test(name))
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      if (!statSync(path).isDirectory()) return [path];
      return readdirSync(path)
        .sort()
        .map((f) => join(path, f))
        .filter((f) => statSync(f).isFile());
    });
  const paths = [...own, ...extra.map((f) => join(dir, f)).filter((f) => existsSync(f))];
  return [...new Set(paths.map(read).filter(Boolean))];
}

interface CargoPackage {
  id: string;
  name: string;
  version: string;
  license: string | null;
  license_file: string | null;
  authors: string[];
  manifest_path: string;
}

export interface CargoMetadata {
  packages: CargoPackage[];
  resolve: {
    root: string;
    nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[];
  };
}

/** The packages of `cargo metadata` that the root crate links: reached over normal dependencies, without the root. */
export function linkedCrates(metadata: CargoMetadata): CargoPackage[] {
  const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
  const names = new Map(metadata.packages.map((p) => [p.id, p.name]));
  const reached = new Set([metadata.resolve.root]);
  for (const id of reached) {
    for (const dep of nodes.get(id)?.deps ?? [])
      if (
        dep.dep_kinds.some((k) => k.kind === null) ||
        LINKED_BUILD_DEPENDENCIES.includes(names.get(dep.pkg) ?? "")
      )
        reached.add(dep.pkg);
  }
  reached.delete(metadata.resolve.root);
  return metadata.packages.filter((p) => reached.has(p.id));
}

/**
 * The `cargo metadata` arguments for the target of the bundle, as the Tauri CLI names it in
 * `TAURI_ENV_TARGET_TRIPLE`; without it the crates of all targets are listed.
 */
export function platformArgs(triple: string | undefined): string[] {
  if (!triple) return [];
  // The universal macOS bundle of Tauri is no target of cargo.
  const triples =
    triple === "universal-apple-darwin"
      ? ["aarch64-apple-darwin", "x86_64-apple-darwin"]
      : [triple];
  return triples.flatMap((t) => ["--filter-platform", t]);
}

/** The standard licenses that apply to the SPDX expression of a package without a license file. */
export function standardLicenses(expression: string): string[] {
  return expression
    .replace(/[()]/g, "")
    .split(/\s+AND\s+/)
    .map((part) => {
      const choices = part.split(/\s+OR\s+|\//);
      const id = STANDARD.find((s) => choices.includes(s));
      if (!id) throw new Error(`no standard license text for "${expression}" (scripts/licenses)`);
      return id;
    });
}

const key = (p: Package) => `${p.name} ${p.version}`;

/**
 * The notices: every package with its license and authors, then every license text once with the packages it
 * belongs to. Packages without a license file are listed under the standard text of their license (`standard`,
 * by SPDX id).
 */
export function render(packages: readonly Package[], standard: Record<string, string>): string {
  const all = [...new Map(packages.map((p) => [`${p.source} ${key(p)}`, p])).values()].sort(
    (a, b) => key(a).localeCompare(key(b), "en"),
  );
  const users = new Map<string, string[]>();
  const without = new Map<string, string[]>();
  for (const p of all) {
    for (const text of p.texts) users.set(text, [...(users.get(text) ?? []), key(p)]);
    if (p.texts.length === 0)
      for (const id of standardLicenses(p.license))
        without.set(id, [...(without.get(id) ?? []), key(p)]);
  }
  const rule = "-".repeat(80);
  const list = (source: Package["source"]) =>
    all
      .filter((p) => p.source === source)
      .map((p) => `${key(p)}: ${p.license}${p.authors ? ` (${p.authors})` : ""}`);
  return [
    "Third-party notices",
    "Nixe contains the following third-party packages.",
    "",
    "npm packages",
    rule,
    ...list("npm"),
    "",
    "Rust crates",
    rule,
    ...list("cargo"),
    "",
    "License texts",
    ...[...users].flatMap(([text, names]) => [rule, `Used by: ${names.join(", ")}`, "", text]),
    rule,
    "Standard license texts, for the packages without a license file of their own",
    ...STANDARD.filter((id) => without.has(id)).flatMap((id) => [
      rule,
      `${id}, used by: ${without.get(id)!.join(", ")}`,
      "",
      standard[id],
    ]),
    "",
  ].join("\n");
}

function run(command: string, args: string[]): string {
  const r = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    // `pnpm` is a `.cmd` file on Windows.
    shell: process.platform === "win32",
  });
  if (r.status !== 0)
    throw new Error(`${command} ${args.join(" ")} failed: ${r.error?.message ?? r.stderr}`);
  return r.stdout;
}

interface NpmEntry {
  name: string;
  versions: string[];
  paths: string[];
  license: string;
  author?: string;
}

function npmPackages(): Package[] {
  const json = run("pnpm", ["--filter", "nixe", "licenses", "list", "--prod", "--json"]);
  return Object.values(JSON.parse(json) as Record<string, NpmEntry[]>)
    .flat()
    .flatMap((e) =>
      e.versions.map((version, i) => ({
        source: "npm" as const,
        name: e.name,
        version,
        license: e.license,
        authors: e.author ?? "",
        texts: licenseTexts(e.paths[i], EXTRA_FILES[e.name]),
      })),
    );
}

function cargoPackages(): Package[] {
  // No `--locked`: the release workflow writes the version into `Cargo.toml` before the build.
  const json = run("cargo", [
    "metadata",
    "--format-version",
    "1",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    ...platformArgs(process.env.TAURI_ENV_TARGET_TRIPLE),
  ]);
  return linkedCrates(JSON.parse(json) as CargoMetadata).map((p) => {
    const extra = [...(EXTRA_FILES[p.name] ?? []), ...(p.license_file ? [p.license_file] : [])];
    return {
      source: "cargo" as const,
      name: p.name,
      version: p.version,
      license: p.license ?? "see license text",
      authors: p.authors.join(", "),
      texts: licenseTexts(dirname(p.manifest_path), extra),
    };
  });
}

/** The standard texts by SPDX id: MIT and Apache-2.0 of the repository, the others of `scripts/licenses`. */
export function standardTexts(): Record<string, string> {
  const texts = Object.fromEntries(
    STANDARD.slice(2).map((id) => [id, read(resolve(root, `scripts/licenses/${id}.txt`))]),
  );
  // Without the copyright line of this repository.
  texts["MIT"] = read(resolve(root, "LICENSE-MIT")).replace(/^Copyright .*\n+/m, "");
  texts["Apache-2.0"] = read(resolve(root, "LICENSE-APACHE"));
  return texts;
}

function main(): void {
  const packages = [...npmPackages(), ...cargoPackages()];
  const standard = standardTexts();
  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, render(packages, standard));
  console.log(`third-party notices: ${packages.length} packages -> ${OUTPUT}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
