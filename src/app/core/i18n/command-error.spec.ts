import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  COMMAND_ERROR_CODES,
  commandErrorMessage,
  commandErrorOf,
  errorDetail,
  type CommandError,
  type CommandErrorCode,
} from "./command-error";
import { explainSyncError } from "../git/git.service";

const error = (
  code: CommandErrorCode,
  params: Record<string, string> = {},
  detail = "raw english",
): CommandError => ({ code, params, detail });

describe("commandErrorMessage", () => {
  it("has a message for every code", () => {
    for (const code of COMMAND_ERROR_CODES) {
      const message = commandErrorMessage(error(code, { host: "h", path: "p" }));
      expect(message.length, code).toBeGreaterThan(0);
    }
  });

  it("covers every code of the Rust core and no other", () => {
    const source = readFileSync("src-tauri/src/command_error.rs", "utf8");
    const rust = [...source.matchAll(/ErrorCode::\w+ => "([a-z-]+)",/g)].map((m) => m[1]);
    expect(new Set(COMMAND_ERROR_CODES)).toEqual(new Set(rust));
  });

  it("puts the parameters into the message", () => {
    expect(commandErrorMessage(error("auth-failed", { host: "ghe.example.com" }))).toContain(
      "ghe.example.com",
    );
    expect(commandErrorMessage(error("auth-required", { host: "github.com" }))).toContain(
      "github.com",
    );
    expect(commandErrorMessage(error("already-exists", { path: "/a/notes" }))).toContain(
      "/a/notes",
    );
  });

  it("names the refused ref and the server's reason of a refused push", () => {
    const message = commandErrorMessage(
      error(
        "push-rejected",
        { ref: "refs/heads/main", message: "protected branch hook declined" },
        "push-rejected:refs/heads/main: protected branch hook declined",
      ),
    );
    expect(message).toContain("refs/heads/main");
    expect(message).toContain("protected branch hook declined");
    expect(message).not.toContain("push-rejected:");
  });

  it("says which files of Git LFS a commit, discard or sync cannot take", () => {
    expect(commandErrorMessage(error("nothing-to-save", { lfs: "pic.png" }))).toContain(
      "commit them with Git: pic.png",
    );
    expect(commandErrorMessage(error("nothing-to-save"))).toBe("Nothing to save");
    expect(commandErrorMessage(error("lfs-file", { path: "pic.png" }))).toContain("pic.png");
    const blocked = error("lfs-blocked", { files: "a.png, b.png" });
    expect(commandErrorMessage(blocked)).toContain("a.png, b.png");
    expect(explainSyncError(blocked)).toBe(commandErrorMessage(blocked));
  });

  it("names the reason of a regular expression that is none", () => {
    expect(commandErrorMessage(error("invalid-search", { reason: "unclosed group" }))).toBe(
      "The regular expression is not valid: unclosed group",
    );
  });

  it("asks to try again when another Git action holds the vault", () => {
    const raw = "vault-busy: another Git action of the vault is still running, try again";
    expect(commandErrorMessage(error("vault-busy", {}, raw))).toBe(
      "Another Git action of the vault is still running. Try again in a moment.",
    );
  });

  it("names the reason when a sync cannot repair the repository", () => {
    const reason = "HEAD is detached and continues no branch; check out a branch with Git";
    expect(
      commandErrorMessage(error("repair-failed", { reason }, `repair-failed: ${reason}`)),
    ).toBe(`The sync could not repair the vault's Git repository: ${reason}`);
  });

  it("has its own message for the file errors", () => {
    const codes = [
      "not-found",
      "no-permission",
      "outside-vault",
      "invalid-name",
      "read-failed",
      "write-failed",
    ] as const;
    const messages = codes.map((code) => commandErrorMessage(error(code, {}, "raw")));
    expect(new Set(messages).size).toBe(codes.length);
    for (const message of messages) expect(message).not.toBe("raw");
  });

  it("shows the raw text of an unknown error", () => {
    expect(commandErrorMessage(error("unknown", {}, "fatal: oops"))).toBe("fatal: oops");
  });

  it("shows the own message of a base error", () => {
    const raw = "The values to sort and group by are too large.";
    expect(commandErrorMessage(error("base", {}, raw))).toBe(raw);
  });

  it("shows a plain string or an Error as before", () => {
    expect(commandErrorMessage("nothing to commit")).toBe("nothing to commit");
    expect(commandErrorMessage(new Error("Error: boom"))).toBe("boom");
  });

  it("does not take an object with an unknown code for a command error", () => {
    const odd = { code: "brand-new", params: {}, detail: "x" };
    expect(commandErrorOf(odd)).toBeNull();
    expect(errorDetail(error("network", {}, "timed out"))).toBe("timed out");
  });
});
