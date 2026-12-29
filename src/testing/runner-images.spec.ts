// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/**
 * #1979: every Linux job of a workflow names one image and none follows `ubuntu-latest`. The image that
 * builds the Linux installers is not in a workflow but in scripts/installers.mts (installers.spec.ts).
 */
const WORKFLOWS = resolve(__dirname, "../../.github/workflows");

interface Workflow {
  jobs: Record<
    string,
    { "runs-on"?: string; strategy?: { matrix?: { platform?: string[] } | string } }
  >;
}

describe("the runner images of the workflows", () => {
  const images = readdirSync(WORKFLOWS).flatMap((file) =>
    Object.entries((parse(readFileSync(join(WORKFLOWS, file), "utf8")) as Workflow).jobs).flatMap(
      ([id, job]) => {
        const matrix = job.strategy?.matrix;
        const platforms = typeof matrix === "object" ? (matrix.platform ?? []) : [];
        return [job["runs-on"] ?? "", ...platforms]
          .filter((image) => image.startsWith("ubuntu"))
          .map((image) => `${file} ${id}: ${image}`);
      },
    ),
  );

  it("are ubuntu-26.04 for every Linux job", () => {
    expect(images).toContain("ci.yml pdf-export: ubuntu-26.04");
    expect(images.filter((image) => !image.endsWith(": ubuntu-26.04"))).toEqual([]);
  });
});
