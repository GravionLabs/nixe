import { MAX_EMBED_DEPTH, notePart } from "./embed";
import { splitFrontmatter } from "./frontmatter";
import { joinPath } from "./paths";
import { taskShape } from "./task-toggle";
import { resolveWikilink } from "./wikilink-resolver";
import { commandErrorMessage } from "../i18n/command-error";

export interface EmbedDeps {
  vaultRoot: string;
  vaultFiles: readonly string[];
  /** Reads a note through the existing read command. */
  read(absolutePath: string): Promise<string>;
  /** Renders markdown with the normal pipeline and returns sanitized HTML. */
  render(text: string, absolutePath: string): string;
}

function placeholder(el: Element, message: string): void {
  const body = el.querySelector(":scope > .embed-body");
  if (!body) return;
  body.textContent = message;
  el.classList.add("embed-placeholder");
}

/**
 * Fills every `.embed[data-embed]` below `root`. `stack` holds the vault-relative notes being
 * embedded (starting with the current one): a repeat is a cycle, and more than
 * `MAX_EMBED_DEPTH` levels is too deep. Both render a placeholder instead of recursing.
 */
export async function expandEmbeds(
  root: ParentNode,
  deps: EmbedDeps,
  stack: readonly string[],
): Promise<void> {
  const embeds = Array.from(root.querySelectorAll<HTMLElement>(".embed[data-embed]"));
  for (const el of embeds) {
    if (el.dataset["expanded"]) continue;
    el.dataset["expanded"] = "1";
    const target = el.dataset["embed"] ?? "";
    // The embed resolves from the note that holds it, the last of the stack.
    const resolved = resolveWikilink(target, deps.vaultFiles, stack.at(-1));
    if (!resolved) {
      placeholder(el, $localize`:@@embed.notFound:Note not found: ${target}:target:`);
      continue;
    }
    if (stack.includes(resolved)) {
      placeholder(el, $localize`:@@embed.cycle:Embed cycle: ${resolved}:note:`);
      continue;
    }
    if (stack.length > MAX_EMBED_DEPTH) {
      placeholder(el, $localize`:@@embed.tooDeep:Embed too deep: ${resolved}:note:`);
      continue;
    }
    const abs = joinPath(deps.vaultRoot, resolved);
    let text: string;
    try {
      text = await deps.read(abs);
    } catch (err) {
      placeholder(
        el,
        $localize`:@@embed.unreadable:Cannot read ${resolved}:note:: ${commandErrorMessage(err)}:reason:`,
      );
      continue;
    }
    const found = notePart(text, target);
    if (found === null) {
      placeholder(el, $localize`:@@embed.sectionNotFound:Section not found: ${target}:target:`);
      continue;
    }
    const part = found.text;
    const offset = found.start;
    const body = el.querySelector(":scope > .embed-body");
    if (!body) continue;
    body.innerHTML = deps.render(part, abs); // sanitized by the caller's render
    // Where the checkboxes of this embed live: the file, the line its first rendered line has in it,
    // and the source of each task line, so a click can tell that the file changed since.
    const target$ = body as HTMLElement;
    target$.dataset["sourcePath"] = abs;
    target$.dataset["lineOffset"] = String(offset);
    const fileLines = splitFrontmatter(text).body.split("\n");
    for (const li of Array.from(body.querySelectorAll<HTMLElement>("li[data-line]"))) {
      if (li.closest(".embed-body") !== body) continue;
      li.dataset["srcLine"] = taskShape(fileLines[offset + Number(li.dataset["line"])] ?? "");
    }
    await expandEmbeds(body, deps, [...stack, resolved]);
  }
}
