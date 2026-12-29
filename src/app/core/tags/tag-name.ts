const TAG_CHAR = /[\p{Alphabetic}\p{N}_\-/]/u;

/** The name in what was typed: without blanks around it and without one leading `#`. */
export function tagName(typed: string): string {
  return typed.trim().replace(/^#/, "");
}

/**
 * Why `name` is no tag, or null when it is one. The rules are those of the core
 * (`vault/meta/tags.rs`), which has the last word, and of `tag.plugin.ts`: this check only answers
 * without a call.
 */
export function tagNameFault(name: string): string | null {
  if (!name) return $localize`:@@tags.name.empty:A tag needs a name.`;
  if (/\s/.test(name)) return $localize`:@@tags.name.blank:A tag has no spaces.`;
  const wrong = [...name].find((char) => !TAG_CHAR.test(char));
  if (wrong !== undefined)
    return $localize`:@@tags.name.character:A tag cannot contain “${wrong}:character:”.`;
  if (name.split("/").some((part) => !part))
    return $localize`:@@tags.name.part:A part between the slashes is empty.`;
  if (name.endsWith("-")) return $localize`:@@tags.name.end:A tag does not end with “-”.`;
  if (!/[^\p{N}\-/_]/u.test(name))
    return $localize`:@@tags.name.letter:A tag needs at least one letter.`;
  return null;
}
