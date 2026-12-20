import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PwshWorker } from "../../helpers/pwsh-worker";

const root = path.resolve(__dirname, "../../..");
const script = path.join(root, "skills/vault/vault-setup/scripts/Invoke-VaultSetup.ps1");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf-8");

describe("standard folder roles of the vault skills (#1646)", () => {
  let worker: PwshWorker;
  let tmp: string;

  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vault-roles-"));
    worker = new PwshWorker(script);
  });
  afterAll(() => {
    worker.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("sets the standard role links without a description", async () => {
    const r = await worker.run(["role", "links", "Links", "-Vault", tmp, "-SkipInstall"], { cwd: tmp });
    expect(r.status).toBe(0);
    const config = JSON.parse(fs.readFileSync(path.join(tmp, ".nixe/config.json"), "utf-8"));
    expect(config.folders.links).toBe("Links");
  });

  it("every list of the skills names the roles of the schema", () => {
    const expected = Object.keys(
      JSON.parse(read("schemas/vault-config.schema.json")).properties.folders.properties,
    ).sort();
    const names = (text: string, pattern: RegExp) =>
      [...text.matchAll(pattern)].map((m) => m[1]).sort();
    const between = (file: string, start: string, end: string) =>
      read(file).split(start)[1].split(end)[0];

    expect(JSON.parse(read("skills/vault/vault-setup/assets/standard-roles.json")).sort()).toEqual(
      expected,
    );
    const inbox = "skills/vault/vault-inbox";
    expect(
      names(between(`${inbox}/references/vault-config.md`, "Standard roles: ", ". A role missing"), /`([a-z]+)`/g),
    ).toEqual(expected);
    expect(
      names(between(`${inbox}/scripts/Get-VaultRoles.ps1`, "$defaults = [ordered]@{", "}"), /(\w+) = '/g),
    ).toEqual(expected);
    expect(
      names(
        between("skills/vault/vault-profile/references/format.md", "when it fits: ", ". Every other key"),
        /`([a-z]+)`/g,
      ),
    ).toEqual(expected);
  });
});
