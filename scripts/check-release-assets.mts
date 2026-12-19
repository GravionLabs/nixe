// Checks the draft release before `publish-release` of `.github/workflows/release.yml` publishes it
// (docs/releasing.md): exits 1 when
//  - `latest.json` lacks one of the four desktop platforms, names another version, or an entry has no
//    signature or points at a file that is not attached together with its `.sig`, or
//  - an expected asset is missing: 2 dmg, 2 `*.app.tar.gz` with `.sig`, setup.exe, msi (not for a pre-release:
//    the MSI bundler rejects its version), AppImage, deb, rpm, apk, 2 extension zips, SBOM and SHA256SUMS.
//
// `node scripts/check-release-assets.mts <version> <latest.json> <assets>`: `<assets>` lists the asset names of
// the release, one per line.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The platforms of `latest.json` every release must have. */
export const PLATFORMS = ["darwin-aarch64", "darwin-x86_64", "linux-x86_64", "windows-x86_64"];

interface Expected {
  label: string;
  matches: (name: string) => boolean;
  signed?: boolean;
}

const named =
  (file: string): Expected["matches"] =>
  (name) =>
    name === file;
const pattern =
  (re: RegExp): Expected["matches"] =>
  (name) =>
    re.test(name);

/** A version with a pre-release label (`1.1.0-rc021`). */
export function isPreRelease(version: string): boolean {
  return version.includes("-");
}

/** The assets a release of `version` needs, besides `latest.json`. */
export function expectedAssets(version: string): Expected[] {
  const expected: Expected[] = [
    { label: "macOS dmg (aarch64)", matches: pattern(/^Nixe_.+_aarch64\.dmg$/) },
    { label: "macOS dmg (x64)", matches: pattern(/^Nixe_.+_x64\.dmg$/) },
    { label: "macOS update (aarch64)", matches: named("Nixe_aarch64.app.tar.gz"), signed: true },
    { label: "macOS update (x64)", matches: named("Nixe_x64.app.tar.gz"), signed: true },
    { label: "Windows setup.exe", matches: pattern(/^Nixe_.+_x64-setup\.exe$/), signed: true },
    { label: "Linux AppImage", matches: pattern(/^Nixe_.+_amd64\.AppImage$/), signed: true },
    { label: "Linux deb", matches: pattern(/^Nixe_.+_amd64\.deb$/) },
    { label: "Linux rpm", matches: pattern(/^Nixe-.+\.x86_64\.rpm$/) },
    { label: "Android apk", matches: named(`Nixe_${version}_android_arm64.apk`) },
    { label: "Chromium extension", matches: named(`nixe-extension-chromium-${version}.zip`) },
    { label: "Firefox extension", matches: named(`nixe-extension-firefox-${version}.zip`) },
    { label: "SBOM", matches: named("sbom.spdx.json") },
    { label: "SHA256SUMS", matches: named("SHA256SUMS") },
  ];
  if (!isPreRelease(version))
    expected.push({
      label: "Windows msi",
      matches: pattern(/^Nixe_.+_x64_.+\.msi$/),
      signed: true,
    });
  return expected;
}

/** The file name a URL of `latest.json` downloads. */
function fileOf(url: string): string {
  return decodeURIComponent(url.slice(url.lastIndexOf("/") + 1));
}

/** Problems of the release of `version`: its `latest.json` (parsed) and the names of its assets. */
export function checkReleaseAssets(
  version: string,
  latestJson: unknown,
  assets: readonly string[],
): string[] {
  const problems: string[] = [];
  const present = new Set(assets);

  for (const { label, matches, signed } of expectedAssets(version)) {
    const found = assets.filter((name) => matches(name));
    if (found.length === 0) {
      problems.push(`missing asset: ${label}`);
      continue;
    }
    if (signed)
      for (const name of found)
        if (!present.has(`${name}.sig`)) problems.push(`missing signature: ${name}.sig`);
  }

  if (!present.has("latest.json")) problems.push("missing asset: latest.json");
  const manifest = (latestJson ?? {}) as { version?: unknown; platforms?: unknown };
  if (manifest.version !== version)
    problems.push(`latest.json names version ${String(manifest.version)}, not ${version}`);
  const platforms =
    manifest.platforms && typeof manifest.platforms === "object"
      ? (manifest.platforms as Record<string, { url?: unknown; signature?: unknown } | undefined>)
      : {};
  for (const platform of PLATFORMS) {
    const entry = platforms[platform];
    if (!entry) {
      problems.push(`latest.json has no platform ${platform}`);
      continue;
    }
    if (typeof entry.signature !== "string" || entry.signature === "")
      problems.push(`latest.json: ${platform} has no signature`);
    if (typeof entry.url !== "string" || entry.url === "") {
      problems.push(`latest.json: ${platform} has no url`);
      continue;
    }
    const file = fileOf(entry.url);
    if (!present.has(file))
      problems.push(`latest.json: ${platform} points at ${file}, not attached`);
    else if (!present.has(`${file}.sig`)) problems.push(`missing signature: ${file}.sig`);
  }
  return [...new Set(problems)];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [version, latestPath, assetsPath] = process.argv.slice(2);
  if (!version || !latestPath || !assetsPath) {
    console.error("usage: check-release-assets.mts <version> <latest.json> <assets>");
    process.exit(2);
  }
  const assets = readFileSync(assetsPath, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  let latestJson: unknown = undefined;
  try {
    latestJson = JSON.parse(readFileSync(latestPath, "utf8"));
  } catch (error) {
    console.error(`::error::cannot read ${latestPath}: ${(error as Error).message}`);
  }
  const problems = checkReleaseAssets(version, latestJson, assets);
  if (latestJson === undefined) problems.unshift(`latest.json is missing or not valid JSON`);
  for (const problem of problems) console.error(`::error::${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log(
    `release ${version}: latest.json has ${PLATFORMS.join(", ")}; all ${assets.length} assets are there.`,
  );
}
