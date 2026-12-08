import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  name?: string;
  if?: string;
  run?: string;
}
interface Job {
  if?: string;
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
  const SECRETS = ["IOS_ASC_KEY_ID", "IOS_ASC_ISSUER_ID", "IOS_ASC_KEY_CONTENT", "APPLE_TEAM_ID"];

  it("starts by hand and on pull requests only", () => {
    expect(Object.keys(workflow.on).sort()).toEqual(["pull_request", "workflow_dispatch"]);
  });

  it("uploads only from a manual run on main or release/next", () => {
    expect(upload.if).toBe(
      "github.event_name == 'workflow_dispatch' && (github.ref == 'refs/heads/main' || github.ref == 'refs/heads/release/next')",
    );
  });

  it("reads secrets only in steps of the job upload, and none but the four of iOS", () => {
    expect(JSON.stringify(others)).not.toMatch(/\bsecrets\b/);
    expect(workflow.env).toBeUndefined();
    expect(upload.env).toBeUndefined();
    const read = [...JSON.stringify(upload).matchAll(/\bsecrets\b(\.\w+)?/g)].map((m) => m[1]);
    expect(new Set(read)).toEqual(new Set(SECRETS.map((name) => `.${name}`)));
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
