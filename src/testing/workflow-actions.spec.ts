import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * #1974: the oldest major of each action that the repository accepts. Older ones of the GitHub and pnpm actions run on
 * Node.js 20, which GitHub deprecates, and setup-node before v6 saves a pnpm cache by itself.
 */
const OLDEST_MAJOR: Record<string, number> = {
  "actions/checkout": 7,
  "actions/setup-node": 7,
  "actions/cache": 6,
  "actions/cache/restore": 6,
  "actions/upload-artifact": 7,
  "actions/download-artifact": 8,
  "pnpm/action-setup": 6,
  "renovatebot/github-action": 48,
};

const ROOT = resolve(__dirname, "../..");
const files = [
  ...readdirSync(resolve(ROOT, ".github/workflows")).map((name) => `.github/workflows/${name}`),
  ...readdirSync(resolve(ROOT, ".github/actions")).map(
    (name) => `.github/actions/${name}/action.yml`,
  ),
];
// The version is a comment beside the commit SHA, so the lines are read as text.
const uses = files.flatMap((file) =>
  readFileSync(resolve(ROOT, file), "utf8")
    .split("\n")
    .flatMap((line) => {
      const [, action, ref, comment] =
        /^\s*(?:- )?uses: ([^\s@]+)@(\S+)(?: # (.*))?$/.exec(line) ?? [];
      return action && action in OLDEST_MAJOR ? [{ file, action, ref, comment }] : [];
    }),
);

describe("the actions of the workflows", () => {
  it("finds every listed action", () => {
    expect([...new Set(uses.map((u) => u.action))].toSorted((a, b) => a.localeCompare(b))).toEqual(
      Object.keys(OLDEST_MAJOR).toSorted((a, b) => a.localeCompare(b)),
    );
  });

  it("pins each one to a commit of a current major, with the version as comment", () => {
    for (const { file, action, ref, comment } of uses) {
      const at = `${file}: ${action}`;
      expect(ref, at).toMatch(/^[0-9a-f]{40}$/);
      const major = /^v(\d+)\.\d+\.\d+\b/.exec(comment ?? "")?.[1];
      expect(Number(major), at).toBeGreaterThanOrEqual(OLDEST_MAJOR[action]);
    }
  });
});
