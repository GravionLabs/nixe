import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  name?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
}
interface Job {
  if?: string;
  environment?: string;
  env?: unknown;
  steps: Step[];
}

/** #1253: who may read the App Store Connect key in testflight.yml. */
describe("testflight workflow", () => {
  const file = resolve(__dirname, "../../.github/workflows/testflight.yml");
  const workflow = parse(readFileSync(file, "utf8")) as {
    on: Record<string, unknown>;
    env?: unknown;
    jobs: Record<string, Job>;
  };
  const { upload, ...others } = workflow.jobs;
  const ASC = ["IOS_ASC_KEY_ID", "IOS_ASC_ISSUER_ID", "IOS_ASC_KEY_CONTENT", "APPLE_TEAM_ID"];
  /** The own distribution certificate and the profiles (#1366); keychain.sh create reads them. */
  const SIGNING = [
    "IOS_DISTRIBUTION_P12_BASE64",
    "IOS_DISTRIBUTION_P12_PASSWORD",
    "IOS_PROFILE_APP_BASE64",
    "IOS_PROFILE_SHARE_BASE64",
  ];
  const SECRETS = [...ASC, ...SIGNING];

  it("starts by hand and on pull requests only", () => {
    expect(Object.keys(workflow.on).sort()).toEqual(["pull_request", "workflow_dispatch"]);
  });

  it("uploads only from a manual run on main or release/next", () => {
    expect(upload.if).toBe(
      "github.event_name == 'workflow_dispatch' && (github.ref == 'refs/heads/main' || github.ref == 'refs/heads/release/next')",
    );
  });

  // #1914: the keys are secrets of the environment, which admits main and release/next only.
  it("names the environment signing in the job upload only", () => {
    expect(upload.environment).toBe("signing");
    for (const job of Object.values(others)) expect(job.environment).toBeUndefined();
  });

  it("reads secrets only in steps of the job upload, and none but the eight of iOS", () => {
    expect(JSON.stringify(others)).not.toMatch(/\bsecrets\b/);
    expect(workflow.env).toBeUndefined();
    expect(upload.env).toBeUndefined();
    const read = new Set(
      [...JSON.stringify(upload).matchAll(/\bsecrets\b(\.\w+)?/g)].map((m) => m[1]),
    );
    for (const name of ASC) expect(read).toContain(`.${name}`);
    for (const name of read) expect(SECRETS.map((secret) => `.${secret}`)).toContain(name);
  });

  it("gives the certificate and the profiles only to the step that runs keychain.sh create", () => {
    const steps = upload.steps.filter((step) =>
      SIGNING.some((name) => JSON.stringify(step).includes(`secrets.${name}`)),
    );
    expect(steps.map((step) => step.run?.trim().split(/\s+/).slice(0, 2).join(" "))).toEqual(
      steps.map(() => "scripts/ios/keychain.sh create"),
    );
    expect(steps.filter(({ env: _, ...rest }) => /\bsecrets\b/.test(JSON.stringify(rest)))).toEqual(
      [],
    );
    const given = steps.flatMap((step) =>
      Object.entries(step.env ?? {})
        .filter(([, value]) => /\bsecrets\b/.test(value))
        .map(([name]) => name),
    );
    expect(SIGNING).toEqual(expect.arrayContaining(given));
    // The keychain goes in any case, after it was made (and before the key file, the last step).
    const remove = upload.steps
      .slice(upload.steps.indexOf(steps.at(-1)!) + 1)
      .find((step) => /^scripts\/ios\/keychain\.sh delete\b/.test(step.run?.trim() ?? ""));
    expect(steps.length > 0 ? remove?.if : "always()").toBe("always()");
  });

  it("removes the key file in any case, as the last step", () => {
    expect(upload.steps.at(-1)).toMatchObject({ name: "Remove the key file", if: "always()" });
  });

  const require = (values: Record<string, string>) =>
    spawnSync("bash", ["-e", "-c", upload.steps[0].run!], {
      encoding: "utf8",
      env: {
        PATH: process.env["PATH"],
        ...Object.fromEntries(SECRETS.map((name) => [name, ""])),
        ...values,
      },
    });

  it("fails first, with the names of the missing secrets", () => {
    const result = require({ IOS_ASC_KEY_ID: "id", IOS_ASC_KEY_CONTENT: "line 1\nline 2" });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe(
      "::error::Secret IOS_ASC_ISSUER_ID is not set\n::error::Secret APPLE_TEAM_ID is not set\n",
    );
  });

  it("goes on when all secrets are set", () => {
    const result = require(Object.fromEntries(SECRETS.map((name) => [name, "x"])));
    expect([result.status, result.stdout]).toEqual([0, ""]);
  });
});
