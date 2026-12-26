import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/** #1914: the signing keys are secrets of the environment `signing`, which admits main and release/next only. */
describe("signing environment of the release workflow", () => {
  const file = resolve(__dirname, "../../.github/workflows/release.yml");
  const { jobs } = parse(readFileSync(file, "utf8")) as {
    jobs: Record<string, { environment?: string; steps: { name?: string; if?: string }[] }>;
  };
  const signing = Object.keys(jobs).filter((id) =>
    /\bsecrets\.(APPLE|TAURI_SIGNING|ANDROID|IOS)_/.test(JSON.stringify(jobs[id])),
  );

  it("is named by exactly the jobs that read a signing key", () => {
    expect(signing).toEqual(["build", "android"]);
    expect(Object.keys(jobs).filter((id) => jobs[id].environment !== undefined)).toEqual(signing);
  });

  // The ref of a pull request or of a run by hand is not admitted: GitHub would refuse the job.
  it("is named only on a push to main", () => {
    for (const id of signing) {
      expect(jobs[id].environment, id).toBe(
        "${{ github.event_name == 'push' && github.ref == 'refs/heads/main' && 'signing' || '' }}",
      );
    }
  });

  it("says so when a run does not sign", () => {
    const say = (id: string) =>
      jobs[id].steps.find(({ name }) => name === "Say that this run does not sign")?.if;
    expect(say("build")).toBe("env.PUBLISH != 'true'");
    expect(say("android")).toBe("env.SIGN_ANDROID != 'true'");
  });
});
