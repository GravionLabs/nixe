// The modes of the palette as `HxPaletteRegistry` takes them: the groups of `PaletteService` as rows of
// `hx-quick-pick`, with their texts and key hints. No I/O: the service stands between them and the app.
import type { HxPaletteMode } from "@gravionlabs/helix-app";
import type { HxQuickPickItem } from "@gravionlabs/helix-ui";

import { basename } from "../markdown/paths";
import { shortcutKeys } from "./command-registry";
import { firstChoice, type PaletteItem } from "./palette-search";
import type { PaletteMode, PaletteService } from "./palette.service";

/** A row of the list; `value` is what it runs. */
export type PaletteRow = HxQuickPickItem<PaletteItem> & { readonly value: PaletteItem };

/** The prefix character of each mode; notes and the choices of a command have none. */
export const MODE_PREFIX: Readonly<Record<Exclude<PaletteMode, "notes" | "choices">, string>> = {
  commands: ">",
  headings: "@",
  tags: "#",
  templates: "/",
  vaults: "~",
};

/** The mode and the search text of what is typed: the first character picks the mode. */
export function parseQuery(raw: string): { mode: PaletteMode; text: string } {
  for (const [mode, prefix] of Object.entries(MODE_PREFIX)) {
    if (raw.startsWith(prefix)) return { mode: mode as PaletteMode, text: raw.slice(1).trim() };
  }
  return { mode: "notes", text: raw };
}

/** Built per call: the translation is loaded before the app starts, but a constant would be fixed earlier. */
const placeholders = (): Record<PaletteMode, string> => ({
  notes: $localize`:@@palette.placeholder.notes:Open note or run command…`,
  commands: $localize`:@@palette.placeholder.commands:Run a command…`,
  headings: $localize`:@@palette.placeholder.headings:Go to heading…`,
  tags: $localize`:@@palette.placeholder.tags:Search a tag…`,
  templates: $localize`:@@palette.placeholder.templates:Insert template…`,
  vaults: $localize`:@@palette.placeholder.vaults:Open recent vault…`,
  choices: $localize`:@@palette.placeholder.choices:Choose…`,
});

const emptyTexts = (): Record<PaletteMode, string> => ({
  notes: $localize`:@@palette.empty.notes:No notes`,
  commands: $localize`:@@palette.empty.commands:No matching command`,
  headings: $localize`:@@palette.empty.headings:No matching heading`,
  tags: $localize`:@@palette.empty.tags:No matching tag`,
  templates: $localize`:@@palette.empty.templates:No matching template`,
  vaults: $localize`:@@palette.empty.vaults:No recent vaults`,
  choices: $localize`:@@palette.empty.choices:Nothing to choose`,
});

const noMatchTexts = (): Record<PaletteMode, string> => ({
  notes: $localize`:@@palette.noMatch.notes:No notes match`,
  commands: $localize`:@@palette.noMatch.commands:No commands match`,
  headings: $localize`:@@palette.noMatch.headings:No headings match`,
  tags: $localize`:@@palette.noMatch.tags:No tags match`,
  templates: $localize`:@@palette.noMatch.templates:No templates match`,
  vaults: $localize`:@@palette.noMatch.vaults:No vaults match`,
  choices: $localize`:@@palette.noMatch.choices:Nothing matches`,
});

/** The name of the field: the title of a chooser, else what can be typed. */
export function inputLabel(title: string | null): string {
  return (
    title ??
    $localize`:@@palette.input.label:Find a note or a command, or type a prefix: > commands, @ headings, # tags, / templates`
  );
}

/** The live region text for `count` rows; *Create note* is an offer, not a result. */
export function resultsText(mode: PaletteMode, rows: readonly PaletteRow[], count: number): string {
  const n = count - rows.filter((row) => row.value.kind === "createNote").length;
  if (n === 0) return noMatchTexts()[mode];
  return n === 1
    ? $localize`:@@palette.results.one:1 result`
    : $localize`:@@palette.results.other:${n}:count: results`;
}

/** What tells one item of a list from another. */
function itemKey(item: PaletteItem): string {
  switch (item.kind) {
    case "saveLink":
      return `link:${item.url}`;
    case "note":
      return `${item.match.entry.rootPath ?? ""}${item.match.entry.path}`;
    case "createNote":
      return "createNote";
    case "command":
      return item.command.id;
    case "heading":
      return `${item.heading.line}`;
    case "tag":
      return item.tag.tag;
    case "template":
      return item.entry.path;
    case "vault":
      return item.path;
    case "choice":
      return item.choice.label;
  }
}

/** The texts of one row. */
function rowContent(
  item: PaletteItem,
  keys: (id: string) => readonly string[],
): Omit<HxQuickPickItem, "id" | "value" | "group"> {
  switch (item.kind) {
    case "saveLink":
      return { label: $localize`:@@palette.saveLink:Save as link`, detail: item.url };
    case "note": {
      const { entry, label, ranges, isAlias } = item.match;
      return {
        label,
        ranges,
        detail: isAlias ? $localize`:@@palette.alias:alias of ${entry.title}:title:` : undefined,
        hint: entry.root ? `${entry.root} ${entry.path}` : entry.path,
      };
    }
    case "createNote":
      return { label: $localize`:@@palette.createNote:Create “${item.name}:name:”` };
    case "command": {
      const shortcut = keys(item.command.id);
      return {
        label: item.command.title,
        detail: item.command.detail,
        keys: shortcut.length ? shortcut : undefined,
        hint: item.label,
      };
    }
    case "heading":
      return { label: item.heading.text, detail: `H${item.heading.level}` };
    case "tag":
      return { label: `#${item.tag.tag.replace("#", "")}`, hint: `${item.tag.count}` };
    case "template":
      return { label: item.entry.name, hint: item.entry.path };
    case "vault":
      return { label: basename(item.path), hint: item.path };
    case "choice":
      return { label: item.choice.label };
  }
}

/**
 * The rows of `items`. A heading stands above the row with a `section` and those after it. The id holds
 * the text, so a new text selects anew.
 */
export function paletteRows(
  items: readonly PaletteItem[],
  text: string,
  keys: (id: string) => readonly string[],
): PaletteRow[] {
  let group: string | undefined;
  return items.map((item) => {
    if ("section" in item && item.section) group = item.section;
    return { ...rowContent(item, keys), id: `${text}\u0000${itemKey(item)}`, group, value: item };
  });
}

/** The key hints of a mode for the selected item; with an empty field the prefixes lead. */
export function paletteHints(
  mode: PaletteMode,
  text: string,
  item: PaletteItem | undefined,
  truncated: boolean,
): { keys: string[]; label: string }[] {
  const hint = (keys: string, label: string) => ({ keys: [keys], label });
  const more = truncated
    ? [
        {
          keys: [],
          label: $localize`:@@palette.more:More notes match; type more to narrow the list.`,
        },
      ]
    : [];
  const keys = [
    hint("↑↓", $localize`:@@palette.hint.move:move`),
    hint("Esc", $localize`:@@palette.hint.close:close`),
  ];
  if (mode === "notes" && !text) {
    return [
      ...more,
      hint(">", $localize`:@@command.palette.hintCommands:commands`),
      hint("@", $localize`:@@command.palette.hintHeadings:headings`),
      hint("#", $localize`:@@command.palette.hintTags:tags`),
      hint("/", $localize`:@@command.palette.hintTemplates:templates`),
      ...keys,
    ];
  }
  const mod = `${shortcutKeys("Mod", navigator.userAgent.includes("Mac"))[0]}+Enter`;
  const enter = (label: string) => hint("Enter", label);
  const actions = () => {
    if (item?.kind === "saveLink") {
      return [
        enter($localize`:@@palette.hint.saveLink:save as link`),
        hint(mod, $localize`:@@palette.hint.newLink:New link dialog`),
      ];
    }
    if (item?.kind === "createNote") return [enter($localize`:@@palette.hint.create:to create`)];
    if (mode === "notes" && item?.kind !== "command") {
      return [
        enter($localize`:@@palette.hint.open:open`),
        hint(mod, $localize`:@@palette.hint.newTab:new tab`),
      ];
    }
    if (item?.kind === "command" || mode === "commands") {
      return [enter($localize`:@@palette.hint.run:run`)];
    }
    return [
      enter(
        mode === "templates"
          ? $localize`:@@palette.hint.insert:insert`
          : $localize`:@@palette.hint.open:open`,
      ),
    ];
  };
  return [...more, ...actions(), ...keys];
}

/** One mode for `HxPaletteRegistry`; its texts follow the signals of the service. */
export function paletteMode(palette: PaletteService, mode: PaletteMode): HxPaletteMode {
  const prefix = mode === "notes" || mode === "choices" ? "" : MODE_PREFIX[mode];
  const clean = (text: string) => (mode === "notes" ? text : text.trim());
  return {
    id: mode,
    prefix,
    label: mode,
    filter: false,
    get placeholder() {
      const title = palette.title();
      if (title !== null) return title;
      return palette.query() || mode === "choices"
        ? placeholders()[mode]
        : $localize`:@@palette.placeholder.empty:Open note or run command… (> commands, @ headings, # tags, / templates)`;
    },
    /** Why there is nothing to list. */
    get emptyMessage() {
      const text = prefix ? palette.query().slice(1) : palette.query();
      return palette.notice() ?? (text.trim() ? noMatchTexts() : emptyTexts())[mode];
    },
    items: (text) => palette.rows(mode, clean(text)),
    hints: (text) => {
      const items = palette.list(mode, clean(text));
      const selected = palette.highlighted();
      const item =
        items.find((i) => `${clean(text)}\u0000${itemKey(i)}` === selected) ??
        items[firstChoice(items)];
      return paletteHints(mode, clean(text), item, palette.truncated(mode, clean(text)));
    },
    run: (row, { mod }) => palette.pick((row as PaletteRow).value, mod),
  };
}
