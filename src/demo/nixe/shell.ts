// What the shell of the demo terminal prints (#1324). It runs nothing: it answers `ls` and `nixe tasks`
// from the demo vault, in the format of the real commands, and any other line with a fixed text.
import type { DemoVault } from "./vault";

/** The output of `line`, ending with a line break, or empty. */
export function shellOutput(line: string, vault: DemoVault): string {
  const command = line.trim();
  if (command === "") return "";
  if (command === "ls") return lines([names(vault).join("  ")]);
  if (command === "nixe tasks")
    return lines(vault.tasks().map((t) => `${t.path}:${t.line}  [ ] ${t.text}`));
  return lines(["This is the terminal of the demo: it runs no commands."]);
}

const names = (vault: DemoVault): string[] =>
  vault
    .listDir(vault.root)
    .map((e) => e.name)
    .sort();

const lines = (texts: string[]): string => texts.map((t) => `${t}\r\n`).join("");
