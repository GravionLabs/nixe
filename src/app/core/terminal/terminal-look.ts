import type { ITerminalOptions, ITheme } from "@xterm/xterm";

/** The 16 ANSI colors in the order of `--nixe-term-ansi-0` to `-15`. */
const ANSI_NAMES = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;

/**
 * The font and colors of a terminal, from the `--nixe-*` variables of `<html>`. xterm measures and
 * paints outside CSS, where `var()` is not resolved, so it gets the computed values. A variable
 * that is not set leaves xterm's default.
 */
export function terminalLook(
  root: Element = document.documentElement,
): Pick<ITerminalOptions, "fontFamily" | "theme"> {
  const style = getComputedStyle(root);
  const read = (name: string) => style.getPropertyValue(name).trim() || undefined;
  const theme: ITheme = {
    background: read("--nixe-term-bg"),
    foreground: read("--nixe-term-fg"),
    cursor: read("--nixe-term-cursor"),
    selectionBackground: read("--nixe-term-selection-bg"),
    selectionForeground: read("--nixe-term-selection-fg"),
  };
  ANSI_NAMES.forEach((name, i) => (theme[name] = read(`--nixe-term-ansi-${i}`)));
  return { fontFamily: read("--nixe-font-mono") ?? "monospace", theme };
}
