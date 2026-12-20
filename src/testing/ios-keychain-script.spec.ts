import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** #1252: `scripts/ios/keychain.sh` with stubs of the Apple tools, so no Mac is needed (moved out of
 * `ios-release-scripts.spec.ts`). */
const root = resolve(__dirname, "../..");

let dir: string;
beforeEach(() => {
  // Resolved, as the script prints its folder (`pwd -P`): on macOS the temp folder is below a symlink.
  dir = realpathSync(mkdtempSync(join(tmpdir(), "nixe-ios-")));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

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

  it.each(["not base64!", "abc", "====", "ab=c"])(
    "exits 1 when a profile is not base64: %j",
    (value) => {
      const { status, output } = run("create", { IOS_PROFILE_SHARE_BASE64: value });
      expect(status).toBe(1);
      expect(output).toContain("IOS_PROFILE_SHARE_BASE64 is not base64");
      expect(existsSync(signing())).toBe(false);
    },
  );

  it("decodes a profile whose base64 is wrapped over lines", () => {
    const wrapped = secrets["IOS_PROFILE_APP_BASE64"]!.replace(/.{8}/g, "$&\r\n");
    expect(run("create", { IOS_PROFILE_APP_BASE64: wrapped }).status).toBe(0);
    expect(readFileSync(join(signing(), "app.mobileprovision"), "utf8")).toBe(PROFILE_APP);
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
