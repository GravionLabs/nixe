// The frontmatter properties of the demo notes, as the index of the core reads them.
import { parse } from "yaml";

/** The properties of a note; none without frontmatter or with one that is no YAML mapping. */
export function frontmatterOf(text: string): Record<string, unknown> {
  const yaml = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1];
  if (!yaml) return {};
  try {
    const data: unknown = parse(yaml);
    return data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Whether `value` equals `wanted` as text, ignoring case, or, for a list, contains it
 * (`value_matches` of src-tauri/src/index/read.rs).
 */
export function valueMatches(value: unknown, wanted: string): boolean {
  if (Array.isArray(value)) return value.some((item) => valueMatches(item, wanted));
  return (
    (typeof value === "string" || typeof value === "number" || typeof value === "boolean") &&
    String(value).toLowerCase() === wanted.toLowerCase()
  );
}
