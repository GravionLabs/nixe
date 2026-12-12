import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** #1252: the command lines of scripts/ios; the Apple tools are stubs, so no Mac is needed. */
const root = resolve(__dirname, "../..");
const APP_PLIST = "src-tauri/gen/apple/nixe_iOS/Info.plist";
const EXTENSION_PLIST = "src-tauri/gen/apple/ShareExtension/Info.plist";
const CONFIG = "src-tauri/tauri.conf.json";
const FILES = [APP_PLIST, EXTENSION_PLIST, CONFIG];

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nixe-ios-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The strings and booleans of the root dict of an XML property list; throws when it is none. */
function plist(file: string): Record<string, string> {
  const xml = new JSDOM(readFileSync(file, "utf8"), { contentType: "text/xml" }).window.document;
  const dict = xml.querySelector("plist > dict")!;
  const entries: Record<string, string> = {};
  for (const key of dict.querySelectorAll(":scope > key")) {
    const value = key.nextElementSibling!;
    entries[key.textContent] =
      value.localName === "string" ? value.textContent : `<${value.localName}>`;
  }
  return entries;
}

describe("scripts/ios/set-version.mjs", () => {
  beforeEach(() => {
    for (const file of [...FILES, "scripts/ios/set-version.mjs"]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      cpSync(join(root, file), join(dir, file));
    }
  });

  const read = (): string[] => FILES.map((file) => readFileSync(join(dir, file), "utf8"));
  const setVersion = (...args: string[]) =>
    spawnSync(process.execPath, [join(dir, "scripts/ios/set-version.mjs"), ...args], {
      encoding: "utf8",
    });

  it.each([
    ["1.30.0-beta.4", "17", "1.30.0"],
    ["1.30.0", "1", "1.30.0"],
    ["0.10.2-rc1+abc", "204", "0.10.2"],
  ])("writes %s with the build %s", (semver, build, version) => {
    const result = setVersion(semver, build);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    for (const file of [APP_PLIST, EXTENSION_PLIST]) {
      const info = plist(join(dir, file));
      expect(info["CFBundleShortVersionString"]).toBe(version);
      expect(info["CFBundleVersion"]).toBe(build);
    }
    const config = JSON.parse(readFileSync(join(dir, CONFIG), "utf8"));
    expect(config.bundle.iOS.bundleVersion).toBe(build);
    expect(config.version).toBe(version);
  });

  it("changes nothing but the versions", () => {
    const masked = (): string[] =>
      read()
        .slice(0, 2)
        .map((text) => text.replace(/(Version(?:String)?<\/key>\s*<string>)[^<]*/g, "$1"));
    const before = masked();
    const config = JSON.parse(read()[2]);
    setVersion("1.30.0", "17");
    expect(masked()).toEqual(before);
    config.version = "1.30.0";
    config.bundle.iOS.bundleVersion = "17";
    expect(JSON.parse(read()[2])).toEqual(config);
  });

  it.each([
    [["1.30", "17"]],
    [["1.30.0.1", "17"]],
    [["v1.30.0", "17"]],
    [["1.30.x", "17"]],
    [["1.30.0-", "17"]],
    [["", "17"]],
    [["1.30.0", "0"]],
    [["1.30.0", "-1"]],
    [["1.30.0", "1.5"]],
    [["1.30.0", "17a"]],
    [["1.30.0", ""]],
    [["1.30.0"]],
    [["1.30.0", "17", "18"]],
    [[]],
  ])("exits 1 and changes nothing with %j", (args) => {
    const before = read();
    const result = setVersion(...args);
    expect(result.status).toBe(1);
    expect(result.stderr).not.toBe("");
    expect(read()).toEqual(before);
  });

  it("exits 1 and changes nothing when the extension has no version", () => {
    const file = join(dir, EXTENSION_PLIST);
    writeFileSync(file, readFileSync(file, "utf8").replace("CFBundleVersion", "Other"));
    const before = read();
    expect(setVersion("1.30.0", "17").status).toBe(1);
    expect(read()).toEqual(before);
  });
});

describe("scripts/ios/export-options.mjs", () => {
  const options = (...args: string[]) =>
    spawnSync(process.execPath, [join(root, "scripts/ios/export-options.mjs"), ...args], {
      encoding: "utf8",
    });

  it("writes a property list for App Store Connect that uploads nothing", () => {
    const file = join(dir, "ExportOptions.plist");
    expect(options("ABCDE12345", file).status).toBe(0);
    expect(plist(file)).toEqual({
      method: "app-store-connect",
      destination: "export",
      signingStyle: "automatic",
      teamID: "ABCDE12345",
      manageAppVersionAndBuildNumber: "<false>",
    });
  });

  it.each(["", "abcde12345", "ABCDE1234", "<true/>&&&"])("refuses the team id %j", (team) => {
    const file = join(dir, "ExportOptions.plist");
    expect(options(team, file).status).toBe(1);
    expect(existsSync(file)).toBe(false);
  });

  it("exits 1 without a file", () => {
    expect(options("ABCDE12345").status).toBe(1);
  });
});

describe("scripts/ios/export.sh", () => {
  const script = join(root, "scripts/ios/export.sh");
  const SECRETS = {
    IOS_ASC_KEY_ID: "KEYID67890",
    IOS_ASC_ISSUER_ID: "11111111-2222-3333-4444-555555555555",
    IOS_ASC_KEY_CONTENT: "-----BEGIN PRIVATE KEY-----\nMIGTsecretline\n-----END PRIVATE KEY-----",
    APPLE_TEAM_ID: "ABCDE12345",
  };
  const ENTITLEMENTS = join(root, "src-tauri/gen/apple/nixe_iOS/nixe_iOS.entitlements");
  /** What `codesign -dvv` prints (to stderr) for a bundle signed for distribution. */
  const signature = (path: string, authority: string): string =>
    [
      `Executable=${path}/Nixe`,
      "Identifier=dev.nixe.app",
      "Format=app bundle with Mach-O thin (arm64)",
      "CodeDirectory v=20500 size=1234 flags=0x0(none) hashes=27+7 location=embedded",
      "Signature size=4797",
      `Authority=${authority}`,
      "Authority=Apple Worldwide Developer Relations Certification Authority",
      "Authority=Apple Root CA",
      `TeamIdentifier=${SECRETS.APPLE_TEAM_ID}`,
      "",
    ].join("\n");
  const DISTRIBUTION = `Apple Distribution: Gravion Labs (${SECRETS.APPLE_TEAM_ID})`;
  /** What `codesign -dvv` prints for an ad-hoc signature (run 48473940478). */
  const adhoc = (path: string): string =>
    [
      `Executable=${path}/Nixe`,
      "Identifier=dev.nixe.app",
      "Format=app bundle with Mach-O thin (arm64)",
      "CodeDirectory v=20400 size=1234 flags=0x2(adhoc) hashes=27+7 location=embedded",
      "Signature=adhoc",
      "Info.plist entries=30",
      "TeamIdentifier=not set",
      "",
    ].join("\n");

  /** Stubs of the Apple tools. Each logs its call; like the real ones they print what they got. */
  const STUBS: Record<string, string> = {
    codesign: `
case "$1" in
  -d) cat "\${@: -1}/entitlements" ;;
  -dvv) cat "\${@: -1}/signature" >&2 ;;
  --verify)
    if [ -f "\${@: -1}/invalid" ]; then
      echo "\${@: -1}: valid on disk" >&2
      echo "\${@: -1}: does not satisfy its designated Requirement" >&2
      exit 3
    fi ;;
  *)
    last="\${@: -1}"
    while [ $# -gt 1 ]; do
      case "$1" in
        -r) cp "$2" "$STUB_DIR/requirement" ;;
        --entitlements) cp "$2" "$last/resigned-entitlements" ;;
      esac
      shift
    done
    echo "$last: replacing existing signature" >&2 ;;
esac`,
    security: `
case "$1" in
  find-identity) cat "$STUB_DIR/identities" ;;
esac`,
    ditto: `
cp -R "\${@: -2:1}" "$STUB_DIR/packed"
echo "repacked" > "\${@: -1}"`,
    xcodebuild: `
echo "Command line invocation: xcodebuild $*"
env
while [ $# -gt 0 ]; do
  case "$1" in
    -exportPath) out="$2" ;;
    -exportOptionsPlist) cp "$2" "$STUB_DIR/options.plist" ;;
    -authenticationKeyPath) cat "$2"; cp "$2" "$STUB_DIR/key" ;;
  esac
  shift
done
[ -z "\${STUB_EXPORT_FAILS:-}" ] || exit 70
touch "$out/Nixe.ipa"`,
    unzip: `cp -R "$STUB_DIR/ipa" "$4"`,
    plutil: `
case "$3" in
  raw) grep -A1 "<key>$2</key>" "$6" | sed -n 's/.*<string>\\(.*\\)<.*/\\1/p' ;;
  *) grep -q application-groups "$6" && cp "$6" "$5" ;;
esac`,
  };

  let archive: string;
  let out: string;

  function bundle(path: string, plistFile: string): void {
    mkdirSync(path, { recursive: true });
    cpSync(join(root, plistFile), join(path, "Info.plist"));
    cpSync(ENTITLEMENTS, join(path, "entitlements"));
    writeFileSync(join(path, "signature"), signature(path, DISTRIBUTION));
  }

  beforeEach(() => {
    archive = join(dir, "private-archive-name.xcarchive");
    out = join(dir, "out");
    mkdirSync(join(dir, "bin"));
    mkdirSync(join(dir, "tmp"));
    for (const [name, body] of Object.entries(STUBS))
      writeFileSync(
        join(dir, "bin", name),
        `#!/usr/bin/env bash\necho "${name} $*" >> "$STUB_DIR/calls"\n${body}\n`,
        { mode: 0o755 },
      );
    for (const app of [
      join(archive, "Products/Applications/Nixe.app"),
      join(dir, "ipa/Payload/Nixe.app"),
    ]) {
      bundle(app, APP_PLIST);
      bundle(join(app, "PlugIns/ShareExtension.appex"), EXTENSION_PLIST);
    }
  });

  function run(env: Record<string, string> = {}, args = [archive, out]) {
    const result = spawnSync("bash", [script, ...args], {
      encoding: "utf8",
      env: {
        PATH: `${join(dir, "bin")}:${dirname(process.execPath)}:${process.env["PATH"]}`,
        TMPDIR: join(dir, "tmp"),
        STUB_DIR: dir,
        ...SECRETS,
        ...env,
      },
    });
    return { status: result.status, output: result.stdout + result.stderr };
  }
  const calls = (): string[] =>
    existsSync(join(dir, "calls"))
      ? readFileSync(join(dir, "calls"), "utf8").trim().split("\n")
      : [];
  const ipaFile = (path: string): string => join(dir, "ipa/Payload/Nixe.app", path);

  function expectNoSecrets(output: string): void {
    expect(output).not.toContain(archive);
    expect(output).not.toContain("private-archive-name");
    expect(output).not.toContain("MIGTsecretline");
    expect(output).not.toContain("AuthKey");
    expect(output).not.toContain(SECRETS.IOS_ASC_KEY_ID);
    expect(output).not.toContain(SECRETS.IOS_ASC_ISSUER_ID);
    expect(output).not.toContain(SECRETS.APPLE_TEAM_ID);
  }

  it("is valid bash", () => {
    expect(spawnSync("bash", ["-n", script]).status).toBe(0);
  });

  it("signs the extension, then the app, exports and checks the IPA", () => {
    const { status, output } = run();
    expect(output).toContain("Exported Nixe 0.1.0 (0.1.0)");
    expect(status).toBe(0);
    const [extension, app, xcodebuild] = calls();
    expect(extension).toMatch(
      /^codesign --force --sign - --entitlements \S+\/ShareExtension\.entitlements \S+\/ShareExtension\.appex$/,
    );
    expect(app).toMatch(
      /^codesign --force --sign - --entitlements \S+\/nixe_iOS\.entitlements \S+\/Nixe\.app$/,
    );
    expect(xcodebuild).toMatch(/^xcodebuild -exportArchive /);
    expect(xcodebuild).toContain(" -allowProvisioningUpdates ");
    expect(xcodebuild).toContain(` -authenticationKeyID ${SECRETS.IOS_ASC_KEY_ID} `);
    expect(xcodebuild).toContain(` -authenticationKeyIssuerID ${SECRETS.IOS_ASC_ISSUER_ID}`);
    expect(readFileSync(join(dir, "key"), "utf8")).toBe(`${SECRETS.IOS_ASC_KEY_CONTENT}\n`);
    expect(plist(join(dir, "options.plist"))["teamID"]).toBe(SECRETS.APPLE_TEAM_ID);
    expectNoSecrets(output);
    expect(readdirSync(join(dir, "tmp"))).toEqual([]);
  });

  it("shows the log of a failed export without the archive path and the key", () => {
    const { status, output } = run({ STUB_EXPORT_FAILS: "1" });
    expect(status).toBe(1);
    expect(output).toContain("Command line invocation: xcodebuild -exportArchive -archivePath ***");
    expect(output).not.toContain("IOS_ASC_KEY_CONTENT");
    expectNoSecrets(output);
    expect(readdirSync(join(dir, "tmp"))).toEqual([]);
  });

  it.each(Object.keys(SECRETS))("names the missing variable %s before any Apple tool", (name) => {
    const { status, output } = run({ [name]: "" });
    expect(status).toBe(1);
    expect(output).toContain(name);
    expect(calls()).toEqual([]);
    expectNoSecrets(output);
  });

  it("exits 1 without an archive, naming no path", () => {
    const { status, output } = run({}, [join(dir, "private-archive-name.none"), out]);
    expect(status).toBe(1);
    expect(calls()).toEqual([]);
    expectNoSecrets(output);
    expect(run({}, [archive]).status).toBe(1);
  });

  it("exits 1 when the output folder already holds an IPA", () => {
    mkdirSync(out);
    writeFileSync(join(out, "old.ipa"), "");
    expect(run().status).toBe(1);
    expect(calls()).toEqual([]);
  });

  it.each([
    ["Nixe.app", "entitlements"],
    ["ShareExtension.appex", "PlugIns/ShareExtension.appex/entitlements"],
  ])("exits 1 when %s in the IPA lost its app group", (name, file) => {
    writeFileSync(ipaFile(file), "<plist><dict/></plist>");
    const { status, output } = run();
    expect(status).toBe(1);
    expect(output).toContain(`${name} in the IPA has no app group`);
  });

  it("exits 1 when a bundle has another app group", () => {
    const file = ipaFile("entitlements");
    writeFileSync(file, readFileSync(file, "utf8").replace("group.dev.nixe.app", "group.other"));
    const { status, output } = run();
    expect(status).toBe(1);
    expect(output).toContain("does not have the app group group.dev.nixe.app");
  });

  it.each([
    ["Nixe.app", ""],
    ["ShareExtension.appex", "PlugIns/ShareExtension.appex"],
  ])("exits 1 when %s in the IPA is signed ad hoc and shows its signature", (name, path) => {
    writeFileSync(ipaFile(join(path, "signature")), adhoc(ipaFile(path)));
    const { status, output } = run();
    expect(status).toBe(1);
    expect(output).toContain(`${name} in the IPA is not signed for distribution`);
    expect(output).toContain("Signature=adhoc");
    expect(output).toContain("TeamIdentifier=not set");
    expect(output).not.toContain("Executable=");
    expect(output).not.toContain("Exported Nixe");
    expectNoSecrets(output);
  });

  it("names the authority and redacts the team id of a bundle signed for development", () => {
    const path = ipaFile("PlugIns/ShareExtension.appex");
    writeFileSync(
      join(path, "signature"),
      signature(path, `Apple Development: Someone (${SECRETS.APPLE_TEAM_ID})`),
    );
    const { status, output } = run();
    expect(status).toBe(1);
    expect(output).toContain("ShareExtension.appex in the IPA is not signed for distribution");
    expect(output).toContain("Authority=Apple Development: Someone (***)");
    expect(output).toContain("TeamIdentifier=***");
    expectNoSecrets(output);
  });

  it.each([
    ["Nixe.app", ""],
    ["ShareExtension.appex", "PlugIns/ShareExtension.appex"],
  ])("exits 1 when the signature of %s fails its own requirement (#1366)", (name, path) => {
    writeFileSync(ipaFile(join(path, "invalid")), "");
    const { status, output } = run();
    expect(status).toBe(1);
    expect(output).toContain("does not satisfy its designated Requirement");
    expect(output).toContain(`${name} in the IPA does not pass the check of its signature`);
    expect(output).not.toContain("outside ASCII");
    expectNoSecrets(output);
  });

  it("says that the certificate name is not ASCII, without the name (#1366)", () => {
    writeFileSync(
      ipaFile("signature"),
      signature(ipaFile(""), `Apple Distribution: Soci\u00e9t\u00e9 (${SECRETS.APPLE_TEAM_ID})`),
    );
    writeFileSync(ipaFile("invalid"), "");
    const { output } = run();
    expect(output).toContain("The name of the certificate has a character outside ASCII");
    expect(output).not.toContain("Soci");
    expectNoSecrets(output);
  });

  it("accepts the authority of Apple's cloud-managed distribution certificate", () => {
    for (const path of [ipaFile(""), ipaFile("PlugIns/ShareExtension.appex")])
      writeFileSync(join(path, "signature"), signature(path, "Apple Distribution"));
    const { status, output } = run();
    expect(output).toContain("Exported Nixe 0.1.0 (0.1.0)");
    expect(status).toBe(0);
  });

  it.each(["CFBundleShortVersionString", "CFBundleVersion"])(
    "exits 1 when %s of app and extension differ",
    (key) => {
      const file = ipaFile("PlugIns/ShareExtension.appex/Info.plist");
      const text = readFileSync(file, "utf8");
      writeFileSync(file, text.replace(new RegExp(`(${key}</key>\\s*<string>)0.1.0`), "$19.9.9"));
      const { status, output } = run();
      expect(status).toBe(1);
      expect(output).toContain("the versions differ");
    },
  );

  describe("with the own certificate (#1366)", () => {
    const IDENTITY = "0123456789ABCDEF0123456789ABCDEF01234567";
    const NAME = `Apple Distribution: Soci\u00e9t\u00e9 Priv\u00e9e (${SECRETS.APPLE_TEAM_ID})`;
    let resign: Record<string, string>;

    beforeEach(() => {
      writeFileSync(
        join(dir, "identities"),
        `  1) ${IDENTITY} "${NAME}"\n     1 valid identities found\n`,
      );
      resign = {
        IOS_RESIGN_KEYCHAIN: join(dir, "signing.keychain-db"),
        IOS_PROFILE_APP: join(dir, "app.mobileprovision"),
        IOS_PROFILE_SHARE: join(dir, "share.mobileprovision"),
      };
      writeFileSync(resign["IOS_RESIGN_KEYCHAIN"]!, "");
      writeFileSync(resign["IOS_PROFILE_APP"]!, "profile of the app");
      writeFileSync(resign["IOS_PROFILE_SHARE"]!, "profile of the extension");
    });

    const resigned = (): string[] => calls().filter((call) => call.includes(" --keychain "));
    const packed = (path: string): string => join(dir, "packed/Nixe.app", path);

    it("re-signs the extension, then the app, with a requirement on the team, and repacks the IPA", () => {
      const { status, output } = run(resign);
      expect(output).toContain("Exported Nixe 0.1.0 (0.1.0)");
      expect(status).toBe(0);
      const [extension, app] = resigned();
      expect(resigned()).toHaveLength(2);
      const options = `--force --keychain ${resign["IOS_RESIGN_KEYCHAIN"]} --sign ${IDENTITY} --entitlements \\S+ -r \\S+`;
      expect(extension).toMatch(
        new RegExp(`^codesign ${options} \\S+/Payload/Nixe\\.app/PlugIns/ShareExtension\\.appex$`),
      );
      expect(app).toMatch(new RegExp(`^codesign ${options} \\S+/Payload/Nixe\\.app$`));
      const requirement = readFileSync(join(dir, "requirement"), "utf8");
      expect(requirement.trim()).toBe(
        `designated => anchor apple generic and certificate leaf[subject.OU] = "${SECRETS.APPLE_TEAM_ID}" and certificate 1[field.1.2.840.113635.100.6.2.1] /* exists */`,
      );
      expect(requirement).not.toContain("subject.CN");
      expect(readFileSync(packed("embedded.mobileprovision"), "utf8")).toBe("profile of the app");
      expect(
        readFileSync(packed("PlugIns/ShareExtension.appex/embedded.mobileprovision"), "utf8"),
      ).toBe("profile of the extension");
      // The entitlements come from the exported signature.
      expect(readFileSync(packed("resigned-entitlements"), "utf8")).toBe(
        readFileSync(ENTITLEMENTS, "utf8"),
      );
      const ditto = calls().find((call) => call.startsWith("ditto "));
      expect(ditto).toMatch(/^ditto -c -k -X --keepParent --sequesterRsrc \S+\/Payload \S+$/);
      expect(readdirSync(out)).toEqual(["Nixe.ipa"]);
      expect(readFileSync(join(out, "Nixe.ipa"), "utf8")).toBe("repacked\n");
      expect(calls().indexOf(ditto!)).toBeGreaterThan(calls().indexOf(app!));
      expect(output).toContain(IDENTITY);
      expect(output).not.toContain("Soci");
      expectNoSecrets(output);
      expect(readdirSync(join(dir, "tmp"))).toEqual([]);
    });

    it("re-signs the frameworks of a bundle before the bundle", () => {
      mkdirSync(join(dir, "ipa/Payload/Nixe.app/Frameworks/Some.framework"), { recursive: true });
      expect(run(resign).status).toBe(0);
      const order = resigned().map((call) => call.split("/").at(-1));
      expect(order).toEqual(["ShareExtension.appex", "Some.framework", "Nixe.app"]);
      expect(resigned()[1]).not.toContain("--entitlements");
    });

    it("redacts the name of the certificate when a re-signed bundle fails the check", () => {
      // codesign shows the name of the certificate in the Authority line.
      writeFileSync(ipaFile("signature"), signature(ipaFile(""), `Other ${NAME}`));
      const { status, output } = run(resign);
      expect(status).toBe(1);
      expect(output).toContain("Nixe.app in the IPA is not signed for distribution");
      expect(output).not.toContain("Soci");
      expectNoSecrets(output);
    });

    it("exits 1 when the keychain has no valid identity, naming none", () => {
      writeFileSync(join(dir, "identities"), "     0 valid identities found\n");
      const { status, output } = run(resign);
      expect(status).toBe(1);
      expect(output).toContain("no valid signing identity");
      expect(resigned()).toEqual([]);
    });

    it.each(["IOS_RESIGN_KEYCHAIN", "IOS_PROFILE_APP", "IOS_PROFILE_SHARE"])(
      "exits 1 before any Apple tool when only %s is missing",
      (name) => {
        const { status, output } = run({ ...resign, [name]: "" });
        expect(status).toBe(1);
        expect(output).toContain(name);
        expect(calls()).toEqual([]);
      },
    );

    it("exits 1 before any Apple tool when a profile is not there", () => {
      rmSync(resign["IOS_PROFILE_SHARE"]!);
      const { status, output } = run(resign);
      expect(status).toBe(1);
      expect(output).toContain("IOS_PROFILE_SHARE");
      expect(calls()).toEqual([]);
    });

    it("does not re-sign without the three variables", () => {
      expect(run().status).toBe(0);
      expect(resigned()).toEqual([]);
      expect(calls().filter((call) => /^(ditto|security) /.test(call))).toEqual([]);
    });
  });
});

describe("scripts/ios/keychain.sh", () => {
  const script = join(root, "scripts/ios/keychain.sh");
  const P12_PASSWORD = "p12-secret-password";
  const PROFILE_APP = "profile of the app\n";
  const PROFILE_SHARE = "profile of the extension\n";
  let secrets: Record<string, string>;

  /** A legacy .p12 as the owner makes it (docs/ios.md), made with the real openssl. */
  beforeEach(() => {
    const openssl = (...args: string[]) => {
      const result = spawnSync("openssl", args, {
        encoding: "utf8",
        env: { ...process.env, P12_PASSWORD },
      });
      expect(result.status, result.stderr).toBe(0);
    };
    openssl(
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=Private Test Name/OU=ABCDE12345",
      "-keyout",
      join(dir, "key.pem"),
      "-out",
      join(dir, "cert.pem"),
    );
    openssl(
      "pkcs12",
      "-export",
      "-inkey",
      join(dir, "key.pem"),
      "-in",
      join(dir, "cert.pem"),
      "-keypbe",
      "PBE-SHA1-3DES",
      "-certpbe",
      "PBE-SHA1-3DES",
      "-macalg",
      "sha1",
      "-passout",
      "env:P12_PASSWORD",
      "-out",
      join(dir, "in.p12"),
    );
    secrets = {
      IOS_DISTRIBUTION_P12_BASE64: readFileSync(join(dir, "in.p12")).toString("base64"),
      IOS_DISTRIBUTION_P12_PASSWORD: P12_PASSWORD,
      IOS_PROFILE_APP_BASE64: Buffer.from(PROFILE_APP).toString("base64"),
      IOS_PROFILE_SHARE_BASE64: Buffer.from(PROFILE_SHARE).toString("base64"),
    };
    mkdirSync(join(dir, "bin"));
    writeFileSync(
      join(dir, "bin/security"),
      `#!/usr/bin/env bash
echo "security $*" >> "$STUB_DIR/calls"
command="$1"
case "$1" in
  create-keychain) touch "\${@: -1}" ;;
  delete-keychain) rm "$2" ;;
  import)
    cp "$2" "$STUB_DIR/imported.p12"
    while [ $# -gt 1 ]; do [ "$1" != -P ] || printf '%s' "$2" > "$STUB_DIR/import-password"; shift; done ;;
  list-keychains) [ "$3" = -s ] || printf '    "/Users/runner/Library/Keychains/login.keychain-db"\n' ;;
  set-key-partition-list) echo "keychain: label: Private Test Name" ;;
esac
[ "$command" != "\${STUB_FAILS:-}" ]
`,
      { mode: 0o755 },
    );
  });

  const signing = (): string => join(dir, "runner-temp/nixe-signing");
  function run(command: string, env: Record<string, string> = {}, args: string[] = []) {
    const result = spawnSync("bash", [script, command, ...args], {
      encoding: "utf8",
      env: {
        PATH: `${join(dir, "bin")}:${process.env["PATH"]}`,
        RUNNER_TEMP: join(dir, "runner-temp"),
        STUB_DIR: dir,
        ...secrets,
        ...env,
      },
    });
    return { status: result.status, stdout: result.stdout, output: result.stdout + result.stderr };
  }
  const calls = (): string[] =>
    existsSync(join(dir, "calls"))
      ? readFileSync(join(dir, "calls"), "utf8").trim().split("\n")
      : [];

  function expectNoSecrets(text: string): void {
    for (const value of Object.values(secrets)) expect(text).not.toContain(value);
    expect(text).not.toContain("Private Test Name");
  }

  beforeEach(() => mkdirSync(join(dir, "runner-temp")));

  it("is valid bash", () => {
    expect(spawnSync("bash", ["-n", script]).status).toBe(0);
  });

  it("makes a keychain for codesign and prints the three paths for $GITHUB_ENV", () => {
    const { status, stdout, output } = run("create");
    expect(output).not.toContain("keychain.sh:");
    expect(status).toBe(0);
    const keychain = join(signing(), "nixe-signing.keychain-db");
    const app = join(signing(), "app.mobileprovision");
    const share = join(signing(), "share.mobileprovision");
    expect(stdout).toBe(
      `IOS_RESIGN_KEYCHAIN=${keychain}\nIOS_PROFILE_APP=${app}\nIOS_PROFILE_SHARE=${share}\n`,
    );
    expect(readFileSync(app, "utf8")).toBe(PROFILE_APP);
    expect(readFileSync(share, "utf8")).toBe(PROFILE_SHARE);
    for (const file of [app, share]) expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(signing()).mode & 0o777).toBe(0o700);
    const security = calls();
    expect(security[0]).toMatch(
      new RegExp(`^security create-keychain -p [0-9a-f]{48} ${keychain}$`),
    );
    const imported = security.find((call) => call.startsWith("security import "));
    expect(imported).toMatch(/ -k \S+nixe-signing\.keychain-db /);
    expect(imported).toMatch(/ -T \/usr\/bin\/codesign$/);
    expect(security).toContain(
      `security list-keychains -d user -s ${keychain} /Users/runner/Library/Keychains/login.keychain-db`,
    );
    expect(security.some((call) => call.startsWith("security set-key-partition-list "))).toBe(true);
    // The .p12 imported is opened by the password of the keychain, not by the secret.
    const password = readFileSync(join(dir, "import-password"), "utf8");
    expect(password).toMatch(/^[0-9a-f]{48}$/);
    const opened = spawnSync(
      "openssl",
      ["pkcs12", "-in", join(dir, "imported.p12"), "-passin", "env:KEYCHAIN_PASSWORD", "-nodes"],
      { encoding: "utf8", env: { ...process.env, KEYCHAIN_PASSWORD: password } },
    );
    expect(opened.status).toBe(0);
    expect(opened.stdout).toContain("PRIVATE KEY");
    expect(opened.stdout).toMatch(/CN ?= ?Private Test Name/);
    expect(readdirSync(signing()).sort()).toEqual([
      "app.mobileprovision",
      "nixe-signing.keychain-db",
      "share.mobileprovision",
    ]);
    expectNoSecrets(security.join("\n"));
    expectNoSecrets(output);
    expect(output).not.toContain(password);
  });

  it.each([
    "IOS_DISTRIBUTION_P12_BASE64",
    "IOS_DISTRIBUTION_P12_PASSWORD",
    "IOS_PROFILE_APP_BASE64",
    "IOS_PROFILE_SHARE_BASE64",
  ])("names the missing secret %s and calls nothing", (name) => {
    const { status, output } = run("create", { [name]: "" });
    expect(status).toBe(1);
    expect(output).toContain(name);
    expect(calls()).toEqual([]);
    expect(existsSync(signing())).toBe(false);
    expectNoSecrets(output);
  });

  it("exits 1 and leaves nothing behind when the password does not open the .p12", () => {
    const { status, output } = run("create", { IOS_DISTRIBUTION_P12_PASSWORD: "wrong" });
    expect(status).toBe(1);
    expect(output).toContain("does not open with IOS_DISTRIBUTION_P12_PASSWORD");
    expect(existsSync(signing())).toBe(false);
    expectNoSecrets(output);
  });

  it("exits 1 when a profile is not base64", () => {
    const { status, output } = run("create", { IOS_PROFILE_SHARE_BASE64: "not base64!" });
    expect(status).toBe(1);
    expect(output).toContain("IOS_PROFILE_SHARE_BASE64 is not base64");
    expect(existsSync(signing())).toBe(false);
  });

  it.each(["import", "set-key-partition-list"])(
    "exits 1 when security %s fails, shows none of its output and removes the keychain",
    (step) => {
      const { status, output } = run("create", { STUB_FAILS: step });
      expect(status).toBe(1);
      expect(output).toContain("keychain.sh: failed");
      expect(calls().at(-1)).toMatch(/^security delete-keychain /);
      expect(existsSync(signing())).toBe(false);
      expectNoSecrets(output);
    },
  );

  it("refuses a folder that is there already", () => {
    mkdirSync(signing());
    expect(run("create").status).toBe(1);
    expect(calls()).toEqual([]);
  });

  it("deletes the keychain and the files, and succeeds a second time", () => {
    expect(run("create").status).toBe(0);
    const first = run("delete", {});
    expect(first.status).toBe(0);
    expect(existsSync(signing())).toBe(false);
    expect(calls().filter((call) => call.startsWith("security delete-keychain "))).toHaveLength(1);
    expect(run("delete").status).toBe(0);
  });

  it("takes a folder as argument", () => {
    const own = join(dir, "own");
    const { status, stdout } = run("create", { RUNNER_TEMP: "" }, [own]);
    expect(status).toBe(0);
    expect(stdout).toContain(`IOS_RESIGN_KEYCHAIN=${own}/nixe-signing.keychain-db\n`);
    expect(run("delete", { RUNNER_TEMP: "" }, [own]).status).toBe(0);
    expect(existsSync(own)).toBe(false);
  });

  it.each([
    [["create"], { RUNNER_TEMP: "" }],
    [["other"], {}],
    [[], {}],
  ])("exits 1 with %j", (args, env) => {
    const result = spawnSync("bash", [script, ...args], {
      encoding: "utf8",
      env: { PATH: process.env["PATH"], ...secrets, ...env },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("keychain.sh:");
  });
});
