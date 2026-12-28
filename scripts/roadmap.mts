// Writes the milestone tables and the open Objectives and Epics of docs/roadmap.md from GitHub.
//
// `pnpm roadmap` rewrites what stands between the markers and the status date; `pnpm roadmap --check` writes nothing,
// prints the difference and exits 1 when the file is not what would be written (the status date does not count).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const ROADMAP = "docs/roadmap.md";

export interface Milestone {
  title: string;
  description: string | null;
  state: "OPEN" | "CLOSED";
  openIssues: number;
  closedIssues: number;
}

export interface Issue {
  number: number;
  title: string;
  state: "OPEN" | "CLOSED";
  url: string;
  labels: string[];
  /** The title of the milestone. */
  milestone: string | null;
}

interface Row {
  name: string;
  version: string;
  content: string;
  features: string;
  /** `M006.2` is [6, 2]. */
  order: [number, number];
}

const VERSION = /\s*\((\d+\.\d+\.\d+)\)\s*$/;
const STATUS = /^Status: (\d{4}-\d{2}-\d{2})/m;

const cell = (text: string) => text.trim().replace(/\s+/g, " ").replaceAll("|", "\\|");

function row(milestone: Milestone, issues: Issue[]): Row {
  const name = milestone.title.replace(VERSION, "");
  const number = /^M(\d+)(?:\.(\d+))?/.exec(name);
  const done =
    milestone.state === "OPEN" && milestone.openIssues === 0 && milestone.closedIssues > 0;
  return {
    name: cell(name),
    version: VERSION.exec(milestone.title)?.[1] ?? "",
    content: cell(`${milestone.description ?? ""}${done ? " (no open issue)" : ""}`),
    features: issues
      .filter((issue) => issue.milestone === milestone.title && issue.labels.includes("feature"))
      .map((issue) => issue.number)
      .sort((a, b) => a - b)
      .map((n) => `#${n}`)
      .join(", "),
    order: number ? [Number(number[1]), Number(number[2] ?? 0)] : [Infinity, 0],
  };
}

const byNumber = (a: Row, b: Row) => a.order[0] - b.order[0] || a.order[1] - b.order[1];
const byVersion = (a: Row, b: Row) =>
  a.version.localeCompare(b.version, "en", { numeric: true }) || byNumber(a, b);

const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => "---"), ...rows]
    .map((cells, i) => (i === 1 ? `|${cells.join("|")}|` : `| ${cells.join(" | ")} |`))
    .join("\n");

const milestoneTable = (rows: Row[]) =>
  table(
    ["Milestone", "Version", "Content", "Features"],
    rows.map((r) => [r.name, r.version, r.content, r.features]),
  );

function between(file: string, marker: string, content: string): string {
  const start = `<!-- roadmap:${marker} -->`;
  const end = `<!-- /roadmap:${marker} -->`;
  const from = file.indexOf(start);
  const to = file.indexOf(end);
  if (from < 0 || to < from)
    throw new Error(`${ROADMAP} lacks the markers ${start} and ${end}; nothing was written`);
  return `${file.slice(0, from + start.length)}\n${content}\n${file.slice(to)}`;
}

/** The new text of the roadmap; `date` is the status date, `2026-12-28`. */
export function writeRoadmap(
  file: string,
  milestones: Milestone[],
  issues: Issue[],
  date: string,
): string {
  const faults = milestones
    .filter(({ state }) => state === "CLOSED")
    .flatMap(({ title, description }) => [
      ...(VERSION.test(title) ? [] : [`${title}: no version in the title`]),
      ...(description?.trim() ? [] : [`${title}: no description`]),
    ]);
  if (faults.length)
    throw new Error(`Closed milestones are incomplete, nothing was written:\n${faults.join("\n")}`);
  if (!STATUS.test(file)) throw new Error(`${ROADMAP} has no line "Status: <date>"`);

  const rows = (state: Milestone["state"]) =>
    milestones.filter((m) => m.state === state).map((m) => row(m, issues));
  const [current, ...planned] = rows("OPEN").sort(byNumber);
  const outcomes = issues
    .filter(
      ({ state, labels }) =>
        state === "OPEN" && (labels.includes("objective") || labels.includes("epic")),
    )
    .sort((a, b) => a.number - b.number)
    .map(({ number, url, title }) => [
      `[#${number}](${url})`,
      cell(title.replace(/^\[(Objective|Epic)\]\s*/, "")),
    ]);

  const tables = {
    shipped: milestoneTable(rows("CLOSED").sort(byVersion)),
    current: milestoneTable(current ? [current] : []),
    planned: milestoneTable(planned),
    objectives: table(["Objective or Epic", "Outcome"], outcomes),
  };
  return Object.entries(tables).reduce(
    (text, [marker, content]) => between(text, marker, content),
    file.replace(STATUS, `Status: ${date}`),
  );
}

/** One request per hundred milestones or issues: both lists come with the same query. */
const QUERY = `query($owner: String!, $name: String!, $milestones: String, $issues: String, $moreMilestones: Boolean!, $moreIssues: Boolean!) {
  repository(owner: $owner, name: $name) {
    milestones(first: 100, after: $milestones) @include(if: $moreMilestones) {
      pageInfo { hasNextPage endCursor }
      nodes {
        title description state
        open: issues(states: OPEN) { totalCount }
        closed: issues(states: CLOSED) { totalCount }
      }
    }
    issues(first: 100, after: $issues, labels: ["feature", "objective", "epic"]) @include(if: $moreIssues) {
      pageInfo { hasNextPage endCursor }
      nodes { number title state url milestone { title } labels(first: 20) { nodes { name } } }
    }
  }
}`;

interface Page<T> {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: T[];
}
interface Answer {
  data: {
    repository: {
      milestones?: Page<
        Pick<Milestone, "title" | "description" | "state"> & {
          open: { totalCount: number };
          closed: { totalCount: number };
        }
      >;
      issues?: Page<
        Pick<Issue, "number" | "title" | "state" | "url"> & {
          milestone: { title: string } | null;
          labels: { nodes: { name: string }[] };
        }
      >;
    };
  };
}

/** Reads through `gh`, which knows the repository of the directory and has the token. */
function readGitHub(): { milestones: Milestone[]; issues: Issue[] } {
  const milestones: Milestone[] = [];
  const issues: Issue[] = [];
  const cursor: { milestones?: string | null; issues?: string | null } = {};
  let moreMilestones = true;
  let moreIssues = true;
  while (moreMilestones || moreIssues) {
    const args = ["api", "graphql", "-f", `query=${QUERY}`];
    args.push("-F", "owner={owner}", "-F", "name={repo}");
    args.push("-F", `moreMilestones=${moreMilestones}`, "-F", `moreIssues=${moreIssues}`);
    for (const [key, value] of Object.entries(cursor))
      if (value) args.push("-f", `${key}=${value}`);
    const out = execFileSync("gh", args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const { repository } = (JSON.parse(out) as Answer).data;
    for (const { open, closed, ...milestone } of repository.milestones?.nodes ?? [])
      milestones.push({
        ...milestone,
        openIssues: open.totalCount,
        closedIssues: closed.totalCount,
      });
    for (const { milestone, labels, ...issue } of repository.issues?.nodes ?? [])
      issues.push({
        ...issue,
        milestone: milestone?.title ?? null,
        labels: labels.nodes.map(({ name }) => name),
      });
    cursor.milestones = repository.milestones?.pageInfo.endCursor;
    cursor.issues = repository.issues?.pageInfo.endCursor;
    moreMilestones = repository.milestones?.pageInfo.hasNextPage ?? false;
    moreIssues = repository.issues?.pageInfo.hasNextPage ?? false;
  }
  return { milestones, issues };
}

function printDifference(file: string, expected: string): void {
  const dir = mkdtempSync(join(tmpdir(), "roadmap-"));
  try {
    const written = join(dir, "roadmap.md");
    writeFileSync(written, expected);
    spawnSync("git", ["diff", "--no-index", "--", file, written], { stdio: "inherit" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Exit codes: 0 done, 1 `--check` found a difference, 2 nothing could be compared or written. */
function main(): void {
  const check = process.argv.includes("--check");
  const file = readFileSync(ROADMAP, "utf8");
  let data: ReturnType<typeof readGitHub>;
  try {
    data = readGitHub();
  } catch (error) {
    const { stderr, message } = error as Error & { stderr?: string };
    console.error(
      `Cannot read GitHub (no network, or gh is missing or not signed in); ${ROADMAP} is unchanged.`,
    );
    console.error(stderr?.trim() || message);
    process.exitCode = 2;
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  const date = check ? (STATUS.exec(file)?.[1] ?? today) : today;
  let expected: string;
  try {
    expected = writeRoadmap(file, data.milestones, data.issues, date);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 2;
    return;
  }
  if (!check) writeFileSync(ROADMAP, expected);
  else if (expected !== file) {
    printDifference(ROADMAP, expected);
    console.error(`${ROADMAP} is not up to date: run pnpm roadmap`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
