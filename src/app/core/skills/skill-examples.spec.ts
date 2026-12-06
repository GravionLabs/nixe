import { describe, expect, it } from "vitest";

import { parseExampleCall, parseExamples } from "./skill-examples";

describe("parseExampleCall", () => {
  it("takes the arguments after the name", () => {
    expect(parseExampleCall("/vault-clip https://x.y --summary", "vault-clip")).toEqual({
      line: "/vault-clip https://x.y --summary",
      args: "https://x.y --summary",
    });
  });

  it("accepts a bare call and surrounding white space", () => {
    expect(parseExampleCall("  /vault  ", "vault")).toEqual({ line: "/vault", args: "" });
  });

  it("refuses another skill, a longer name and a line without /", () => {
    expect(parseExampleCall("/vault-clip", "vault")).toBeNull();
    expect(parseExampleCall("/other x", "vault")).toBeNull();
    expect(parseExampleCall("vault setup", "vault")).toBeNull();
    expect(parseExampleCall("$vault setup", "vault")).toBeNull();
  });
});

describe("parseExamples", () => {
  const text = [
    "## Set up",
    "",
    "```",
    "/vault setup",
    "```",
    "",
    "Creates the folders.",
    "",
    "## Other",
    "",
    "```sh",
    "/other x",
    "npm test",
    "```",
    "",
    "## Two calls",
    "~~~text",
    "/vault update",
    "/vault",
    "~~~",
  ].join("\n");

  it("splits at the blocks with a call of the skill", () => {
    const segments = parseExamples(text, "vault");
    expect(segments.map((s) => s.kind)).toEqual(["markdown", "calls", "markdown", "calls"]);
    expect(segments[1]).toEqual({
      kind: "calls",
      text: "```\n/vault setup\n```",
      calls: [{ line: "/vault setup", args: "setup" }],
    });
    expect(segments[3].kind === "calls" && segments[3].calls.map((c) => c.args)).toEqual([
      "update",
      "",
    ]);
  });

  it("keeps a block of another skill in the Markdown", () => {
    const segments = parseExamples(text, "vault");
    expect(segments[2].kind === "markdown" && segments[2].text).toContain("/other x");
  });

  it("gives no calls for a text without a fence or a matching line", () => {
    expect(parseExamples("# A\n\n/vault x\n", "vault")).toEqual([
      { kind: "markdown", text: "# A\n\n/vault x\n" },
    ]);
    expect(parseExamples("", "vault")).toEqual([]);
  });

  it("reads an unclosed fence to the end and handles CRLF", () => {
    const segments = parseExamples("## A\r\n```\r\n/vault x", "vault");
    expect(segments[1]).toMatchObject({ kind: "calls", calls: [{ args: "x" }] });
  });

  it("does not close a fence on a shorter marker", () => {
    const segments = parseExamples("````\n```\n/vault x\n````", "vault");
    expect(segments).toHaveLength(1);
    expect(segments[0].kind).toBe("calls");
  });
});
