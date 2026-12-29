// @vitest-environment node
import { describe, expect, it } from "vitest";
import { type Issue, type Milestone, writeRoadmap } from "../../scripts/roadmap.mts";

/** #1991: the milestone tables of docs/roadmap.md come from GitHub. */
const marked = (marker: string, content = "") =>
  `<!-- roadmap:${marker} -->\n${content}<!-- /roadmap:${marker} -->\n`;

const FILE = [
  "# Roadmap\n\nStatus: 2026-12-20. Epic: #44.\n\n### Shipped\n\n",
  marked("shipped", "| old |\n"),
  "\nHand-written between.\n\n",
  marked("current"),
  marked("planned"),
  marked("objectives"),
  "\n## Risks\n",
].join("");

const milestone = (
  title: string,
  state: Milestone["state"],
  description: string,
  openIssues = state === "OPEN" ? 1 : 0,
): Milestone => ({ title, state, description, openIssues, closedIssues: 1 });

const issue = (
  number: number,
  label: string,
  title: string,
  milestone: string | null = null,
  state: Issue["state"] = "CLOSED",
): Issue => ({
  number,
  title,
  state,
  url: `https://example.test/${number}`,
  labels: [label],
  milestone,
});

const MILESTONES = [
  milestone("M019 App Store", "OPEN", "Store | texts"),
  milestone("M003.1 – History (1.5.0)", "CLOSED", "History\r\nper note"),
  milestone("M017.7 German UI", "OPEN", "German everywhere", 0),
  milestone("M003 – Sync (1.3.0)", "CLOSED", "Git sync"),
  milestone("M017 Find", "OPEN", "Find and write"),
  milestone("M010 iOS (1.27.0)", "CLOSED", "iOS"),
  milestone("M003.2 – Shell (1.4.0)", "CLOSED", "Shell"),
];

const ISSUES = [
  issue(52, "feature", "[Feature] Sync", "M003 – Sync (1.3.0)"),
  issue(14, "feature", "[Feature] Status", "M003 – Sync (1.3.0)"),
  issue(755, "feature", "[Feature] Tasks", "M017 Find"),
  issue(1936, "epic", "[Epic] Daily features", null, "OPEN"),
  issue(743, "objective", "[Objective] Nixe on the iPhone", null, "OPEN"),
  issue(745, "objective", "[Objective] Done"),
];

const HEAD = "| Milestone | Version | Content | Features |\n|---|---|---|---|\n";

describe("the roadmap writer", () => {
  const written = writeRoadmap(FILE, MILESTONES, ISSUES, "2026-12-28");

  it("writes the tables and the status date, and leaves the other text", () => {
    expect(written).toBe(
      [
        "# Roadmap\n\nStatus: 2026-12-28. Epic: #44.\n\n### Shipped\n\n",
        marked(
          "shipped",
          `${HEAD}| M003 – Sync | 1.3.0 | Git sync | #14, #52 |
| M003.2 – Shell | 1.4.0 | Shell |  |
| M003.1 – History | 1.5.0 | History per note |  |
| M010 iOS | 1.27.0 | iOS |  |
`,
        ),
        "\nHand-written between.\n\n",
        marked("current", `${HEAD}| M017 Find |  | Find and write | #755 |\n`),
        marked(
          "planned",
          `${HEAD}| M017.7 German UI |  | German everywhere (no open issue) |  |
| M019 App Store |  | Store \\| texts |  |
`,
        ),
        marked(
          "objectives",
          "| Objective or Epic | Outcome |\n|---|---|\n" +
            "| [#743](https://example.test/743) | Nixe on the iPhone |\n" +
            "| [#1936](https://example.test/1936) | Daily features |\n",
        ),
        "\n## Risks\n",
      ].join(""),
    );
  });

  it("changes nothing on a second run", () => {
    expect(writeRoadmap(written, MILESTONES, ISSUES, "2026-12-28")).toBe(written);
  });

  it("names every closed milestone without a version or a description", () => {
    const faulty = [milestone("M001 – Viewer", "CLOSED", "Viewer")].concat(
      milestone("M002 – Editor (1.0.5)", "CLOSED", " "),
    );
    expect(() => writeRoadmap(FILE, faulty, [], "2026-12-28")).toThrow(
      "nothing was written:\nM001 – Viewer: no version in the title\n" +
        "M002 – Editor (1.0.5): no description",
    );
  });

  it.each([
    ["a missing marker", FILE.replace("<!-- /roadmap:planned -->", ""), "roadmap:planned"],
    ["a missing status date", FILE.replace("Status:", "State:"), "Status: <date>"],
  ])("refuses a file with %s", (_, file, message) => {
    expect(() => writeRoadmap(file, MILESTONES, ISSUES, "2026-12-28")).toThrow(message);
  });
});
