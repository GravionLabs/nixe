import { matchesGlob } from "node:path";

/** GitHub's `paths` filter: a file runs the workflow when the last pattern it matches is a positive one. */
export const triggers = (paths: string[], file: string): boolean => {
  let included = false;
  for (const pattern of paths) {
    const negated = pattern.startsWith("!");
    if (!matchesGlob(file, negated ? pattern.slice(1) : pattern)) continue;
    included = !negated;
  }
  return included;
};
