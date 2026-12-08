import type { Command } from "../commands/command-registry";

/**
 * The commands of the stored toolbar ids, in their order. An id without a command, or whose command has no icon to
 * draw, is left out; a duplicate counts once.
 */
export function toolbarButtons(ids: readonly string[], commands: readonly Command[]): Command[] {
  const byId = new Map(commands.filter((c) => c.icon).map((c) => [c.id, c]));
  return [...new Set(ids)].map((id) => byId.get(id)).filter((c) => c !== undefined);
}
