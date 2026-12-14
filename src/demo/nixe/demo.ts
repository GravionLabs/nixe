import type { BaseSort, TaskFilter } from "../../app/core/file/backend";
// The answers of the demo backend (#400, #403): the commands the app calls when it starts, opens a
// vault, shows a note and edits it, and those of the Git views, the workspaces and the terminal. A command that is not answered here fails the run with its name
// (`kit/backend.ts`), so a new feature shows up as a red e2e test, not as a silent empty panel.
import { DemoBackend } from "../kit/backend";
import { openPath } from "../tauri/opener";
import type {
  MindMapStart,
  NewHighlight,
  OwnLocations,
  PluginList,
  Workspace,
} from "../../app/core/file/backend";
import { DEMO_BOOK } from "./book";
import { NOTES, TIME, VAULT } from "./data";
import { DemoGit } from "./git";
import { DEMO_PROFILES, previewProfiles } from "./profiles";
import { DemoHighlights } from "./highlights";
import { DEMO_PDF } from "./pdf";
import { DemoScripts, SCRIPT_FILES } from "./scripts";
import { DEMO_EXAMPLES, DEMO_SKILLS, DEMO_SKILL_AGENTS } from "./skills";
import { shellOutput } from "./shell";
import { DemoVault } from "./vault";

const num = (args: Record<string, unknown> | undefined, key: string): number => {
  const value = args?.[key];
  return typeof value === "number" ? value : 0;
};

const strOrNull = (args: Record<string, unknown> | undefined, key: string): string | null => {
  const value = args?.[key];
  return typeof value === "string" ? value : null;
};

const strings = (args: Record<string, unknown> | undefined, key: string): string[] => {
  const value = args?.[key];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
};

/** What the shell of the demo terminal prints; the bytes travel as base64 like the Rust core's. */
const PROMPT = "demo@nixe:~/Notes$ ";
const toBase64 = (text: string): string => {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const str = (args: Record<string, unknown> | undefined, key: string): string => {
  const value = args?.[key];
  return typeof value === "string" ? value : "";
};

export interface NixeDemo {
  backend: DemoBackend;
  vault: DemoVault;
}

declare global {
  interface Window {
    /** Empty folders (vault-relative) a test adds to the demo vault before the app starts. */
    __demoDirs?: string[];
    /** Files (vault-relative path and text) a test or a screenshot adds to the demo vault before the app starts. */
    __demoNotes?: Record<string, string>;
  }
}

export function createNixeDemo(): NixeDemo {
  const backend = new DemoBackend();
  const vault = new DemoVault(VAULT, { ...NOTES, ...SCRIPT_FILES }, Date.parse(TIME));
  const git = new DemoGit(vault, Date.parse(TIME));
  for (const dir of globalThis.window?.__demoDirs ?? []) vault.makeDir(`${VAULT}/${dir}`);
  for (const [path, text] of Object.entries(globalThis.window?.__demoNotes ?? {}))
    vault.write(`${VAULT}/${path}`, text);
  const scripts = new DemoScripts();
  const workspaces = new Map<string, Workspace>();
  let vaultWorkspace: Workspace | null = null;
  // The own location variables of the device (#495), in memory like the workspaces.
  let locations: OwnLocations = { variables: { Books: "/demo/Books" } };
  const tokens = new Set<string>();
  const sessions = new Map<number, string>();
  let nextSession = 1;
  // Starts the app in the demo vault; the writes of the app stay in memory.
  let settings: string | null = JSON.stringify({ lastFolder: VAULT, recentVaults: [VAULT] });
  let bookmarks: string | null = null;
  let searches: string | null = null;
  let folds: string | null = null;
  const positions = new Map<string, string>();
  const pdfPositions = new Map<string, string>();
  const highlights = new DemoHighlights(Date.parse(TIME));
  // The folder roles of `.nixe/config.json`, in memory (#446).
  const roles = new Map<string, { path: string; description: string | null }>();
  // `inbox.convert` of `.nixe/config.json`, in memory (#949).
  let inboxConvert = true;
  const layout = () => ({
    language: null,
    inboxConvert,
    folders: Object.fromEntries(
      [...roles].map(([role, e]) => [role, { ...e, missing: !vault.exists(`${VAULT}/${e.path}`) }]),
    ),
    files: {},
  });
  // The file `.nixe/config.json` as the editor of the app writes it (#1091); null: there is none.
  let configText: string | null = null;
  type RoleEntry = string | { path?: string; description?: string };
  const entryPath = (e: RoleEntry): string => (typeof e === "string" ? e : (e.path ?? ""));
  const entryText = (e: RoleEntry): string | null =>
    typeof e === "string" ? null : (e.description ?? null);
  /** The rules of the core for the roles: one role per folder (the second one is the fault). */
  const configFaults = (text: string): { path: string; message: string }[] => {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (err) {
      return [{ path: "$", message: `The file is no valid JSON: ${String(err)}` }];
    }
    if (typeof json !== "object" || json === null || Array.isArray(json))
      return [{ path: "$", message: "The file is not a JSON object." }];
    const folders = (json as { folders?: Record<string, RoleEntry> }).folders ?? {};
    const seen = new Map<string, string>();
    const faults: { path: string; message: string }[] = [];
    for (const [role, entry] of Object.entries(folders)) {
      const path = entryPath(entry).replace(/^\/+|\/+$/g, "");
      const first = seen.get(path);
      if (first)
        faults.push({
          path: `folders.${role}`,
          message: `The folder "${path}" has the role ${first} already; one role per folder.`,
        });
      else seen.set(path, role);
    }
    return faults;
  };
  const effectiveConfig = (): string =>
    `${JSON.stringify(
      {
        schemaVersion: 1,
        folders: Object.fromEntries(
          [...roles].map(([role, e]) => [role, e.description ? { ...e } : e.path]),
        ),
        inbox: { convert: inboxConvert },
      },
      null,
      2,
    )}\n`;
  // The plugins of the demo vault (#910): one valid, one with an invalid manifest; enabled in memory.
  const enabledPlugins = new Set<string>();
  const pluginData = new Map<string, string>();
  const pluginList = (): PluginList => ({
    vault: VAULT,
    plugins: [
      {
        id: "broken-plugin",
        manifest: '{ "id": "broken-plugin", "name": "Broken plugin" }',
        fault: null,
        enabled: false,
      },
      {
        id: "number-headings-obsidian",
        manifest:
          '{ "id": "number-headings-obsidian", "name": "Number Headings", "version": "1.16.0" }',
        fault: null,
        enabled: enabledPlugins.has("number-headings-obsidian"),
      },
    ],
  });
  // `links.colors` of `.nixe/config.json`, in memory (#681).
  const linkColors = new Map<string, string>([
    ["Reading", "blue"],
    ["Recipes", "orange"],
  ]);

  backend.fixed({
    take_pending_file: null,
    take_pending_export: null,
    finish_export: null,
    read_appearance: [],
    appearance_dir: "/demo/config",
    read_vault_bookmarks: null,
    write_vault_bookmarks: null,
    set_menu_shortcuts: 0,
    find_vault_root: VAULT,
    find_wiki_root: VAULT,
    obsidian_settings: [],
    import_obsidian_settings: { written: [], sources: [], warnings: [] },
    link_format: "shortest",
    new_note_location: { location: "root", folder: "" },
    template_folder: null,
    daily_notes_config: { folder: "Daily", format: "YYYY-MM-DD", template: null },
    last_vault_operation: null,
    is_utf8_file: true,
    conflict_pair: null,
    watch_file: null,
    watch_roots: null,
    read_data_uri: null,
    read_bundled_data_uri: null,
    index_start: null,
    related_notes: [],
    unlinked_mentions: [],
    git_provider_available: false,
  });

  backend.answer({
    scripts_list: () => scripts.list(),
    skills_list: () => DEMO_SKILLS,
    plugins_list: () => pluginList(),
    plugin_set_enabled: (a) => {
      if (a?.["enabled"] === true) enabledPlugins.add(str(a, "id"));
      else enabledPlugins.delete(str(a, "id"));
    },
    plugin_data_load: (a) => pluginData.get(str(a, "id")) ?? null,
    plugin_data_save: (a) => void pluginData.set(str(a, "id"), str(a, "text")),
    skill_agents: () => DEMO_SKILL_AGENTS,
    script_trust: (a) => {
      const file = str(a, "file");
      if (scripts.trust(file, strings(a, "grants"), a?.["trigger"] === true))
        queueMicrotask(() => backend.emit("script-trigger", { script: file, state: "offered" }));
    },
    script_run: (a) => scripts.run(str(a, "file")),
    script_trigger_offered: () => scripts.offered(),
    script_trigger_run_offered: (a) => scripts.runOffered(str(a, "script"), str(a, "file")),
    script_stop: () => false,
    // The browser has no log file; the line goes to the console (`info`, so the forward of
    // console.error and console.warn does not see it again).
    log_path: () => "/demo/logs/nixe.log",
    log_read: () => "INFO nixe demo build, no log file\n",
    log_set_level: (a) => str(a, "level"),
    log_command_error: () => null,
    log_write: (a) => console.info(`[nixe ${str(a, "level")}] ${str(a, "message")}`),
    read_app_settings: () => settings,
    write_app_settings: (a) => void (settings = str(a, "content")),
    read_app_bookmarks: () => bookmarks,
    write_app_bookmarks: (a) => void (bookmarks = str(a, "content")),
    read_vault_searches: () => searches,
    write_vault_searches: (a) => void (searches = str(a, "content")),
    read_epub_position: (a) => positions.get(str(a, "key")) ?? null,
    write_epub_position: (a) => void positions.set(str(a, "key"), str(a, "content")),
    read_pdf_position: (a) => pdfPositions.get(str(a, "key")) ?? null,
    write_pdf_position: (a) => void pdfPositions.set(str(a, "key"), str(a, "content")),
    highlight_add: (a) => highlights.add(a?.["highlight"] as NewHighlight),
    highlight_list: (a) => highlights.list(str(a, "root"), str(a, "path"), strOrNull(a, "url")),
    highlight_get: (a) => highlights.get(str(a, "id")),
    highlight_set_comment: (a) => highlights.setComment(str(a, "id"), str(a, "comment")),
    highlight_remove: (a) => highlights.remove(str(a, "id")),
    read_folds: () => folds,
    write_folds: (a) => void (folds = str(a, "content")),
    vault_layout: () => layout(),
    validate_vault_config: (a) => {
      const text = strOrNull(a, "text");
      return text === null ? [] : configFaults(text);
    },
    read_vault_config: () =>
      configText === null
        ? { text: effectiveConfig(), exists: false }
        : { text: configText, exists: true },
    write_vault_config: (a) => {
      const [text, expected] = [str(a, "text"), strOrNull(a, "expected")];
      if (expected !== configText) throw "changed-on-disk";
      const [fault] = configFaults(text);
      if (fault) throw `${fault.path}: ${fault.message}`;
      const json = JSON.parse(text) as {
        schemaVersion?: number;
        folders?: Record<string, RoleEntry>;
      };
      roles.clear();
      for (const [role, entry] of Object.entries(json.folders ?? {}))
        roles.set(role, { path: entryPath(entry), description: entryText(entry) });
      configText = `${JSON.stringify({ schemaVersion: 1, ...json }, null, 2)}\n`;
      return layout();
    },
    set_folder_role: (a) => {
      const [path, role] = [str(a, "path"), str(a, "role")];
      const taken = [...roles].find(([name, e]) => name === role && e.path !== path);
      if (taken) throw `The role ${role} is already set on ${taken[1].path}.`;
      roles.set(role, { path, description: strOrNull(a, "description") });
      return layout();
    },
    set_inbox_convert: (a) => {
      inboxConvert = a?.["on"] === true;
      return layout();
    },
    remove_folder_role: (a) => {
      for (const [role, e] of roles) if (e.path === str(a, "path")) roles.delete(role);
      return layout();
    },
    is_dir: (a) => vault.isDir(str(a, "path")),
    is_file: (a) => vault.isFile(str(a, "path")),
    path_exists: (a) => vault.exists(str(a, "path")),
    list_dir: (a) => vault.listDir(str(a, "path"), roles.get("inbox")?.path),
    list_folders: (a) => vault.listFolders(str(a, "path")),
    list_vault_files: () => vault.relativeFiles(),
    read_text_file: (a) => {
      const path = str(a, "path");
      const demo = Object.entries(DEMO_EXAMPLES).find(([rel]) => path.endsWith(`/${rel}`));
      return demo ? demo[1] : vault.read(path);
    },
    read_vault_file: (a) => {
      const path = str(a, "path");
      if (!path.startsWith(`${vault.root}/`)) throw `outside the vault: ${path}`;
      return vault.read(path);
    },
    // No book is stored in the demo vault; the answer keeps the refusals of the Rust command
    // (extension, root) and returns the bytes of the sample book for any other path.
    // The demo has no network: a link to a book on the web "downloads" the sample book.
    download_epub: (a) => {
      const url = str(a, "url");
      if (!/^https:\/\//i.test(url)) throw `only https URLs are downloaded: ${url}`;
      return `${vault.root}/.downloads/books/web.epub`;
    },
    read_epub: (a) => {
      const path = str(a, "path");
      const roots = [vault.root, ...strings(a, "roots")];
      if (!path.toLowerCase().endsWith(".epub")) throw `not an EPUB file: ${path}`;
      if (!roots.some((r) => path === r || path.startsWith(`${r.replace(/\/$/, "")}/`))) {
        throw `outside the open roots and the vault: ${path}. Use "Add folder to workspace…" to add its folder.`;
      }
      return [...DEMO_BOOK];
    },
    // Like read_epub: the refusals of the Rust command and the sample PDF for any other path (#831).
    read_pdf: (a) => {
      const path = str(a, "path");
      const roots = [vault.root, ...strings(a, "roots")];
      if (!path.toLowerCase().endsWith(".pdf")) throw `not a PDF file: ${path}`;
      if (!roots.some((r) => path === r || path.startsWith(`${r.replace(/\/$/, "")}/`))) {
        throw `outside the open roots and the vault: ${path}. Use "Add folder to workspace…" to add its folder.`;
      }
      return [...DEMO_PDF];
    },
    write_text_file: (a) => vault.write(str(a, "path"), str(a, "content")),
    replace_text_file: (a) => {
      const path = str(a, "path");
      if (vault.read(path) !== str(a, "expected"))
        throw `${path}: the note changed on disk; nothing was written`;
      vault.write(path, str(a, "content"));
    },
    create_file: (a) => {
      if (vault.exists(str(a, "path"))) throw "already exists";
      vault.write(str(a, "path"), "");
    },
    create_dir: (a) => vault.makeDir(str(a, "path")),
    index_status: () => {
      const notes = vault.notes().length;
      return { state: "ready", done: notes, total: notes, notes, error: null };
    },
    notes: () => vault.notes(),
    note_meta: (a) => vault.meta(str(a, "path")),
    backlinks: (a) => vault.backlinks(str(a, "path")),
    notes_by_property: (a) => vault.notesByProperty(str(a, "key"), strOrNull(a, "value")),
    tags: () => vault.tags(),
    properties: (a) =>
      strOrNull(a, "property") === null
        ? vault.properties(strOrNull(a, "folder"))
        : vault.propertyValues(str(a, "property"), strOrNull(a, "folder")),
    base_views: (a) => vault.baseViews(str(a, "source")),
    base_query: (a) =>
      vault.baseQuery(
        str(a, "source"),
        (a?.["view"] as number | null | undefined) ?? null,
        (a?.["sort"] as BaseSort | null | undefined) ?? null,
      ),
    link_reader_notes: () => vault.linkReaderNotes(),
    tasks: (a) => vault.tasks(a?.["filter"] as TaskFilter | undefined),
    // The demo makes no archive copies.
    link_archive_states: () => ({}),
    // The demo rewrites no links (the Rust core does), so there is nothing to ask about.
    relink_preview: () => [],
    rename_path: (a) => {
      const [from, to] = [str(a, "from"), str(a, "to")];
      vault.rename(from, to);
      // The colors of the collections follow, as `rename_roles` does.
      const links = `${vault.root}/Links/`;
      if (from.startsWith(links) && to.startsWith(links)) {
        const [old, next] = [from.slice(links.length), to.slice(links.length)];
        for (const [collection, color] of Array.from(linkColors)) {
          if (collection !== old && !collection.startsWith(`${old}/`)) continue;
          linkColors.delete(collection);
          linkColors.set(next + collection.slice(old.length), color);
        }
      }
      return [];
    },
    link_colors: () => Object.fromEntries(linkColors),
    set_link_color: (a) => {
      const [collection, color] = [str(a, "collection"), strOrNull(a, "color")];
      if (color === null) linkColors.delete(collection);
      else linkColors.set(collection, color);
      return Object.fromEntries(linkColors);
    },
    // The demo has no application of the system: the opener stub records the file.
    open_link_archive: (a) => {
      const note = str(a, "note");
      const folder = note.slice(0, note.lastIndexOf("/") + 1);
      return openPath(`${vault.root}/${folder}${str(a, "file")}`);
    },
    search_notes: (a) => vault.search(str(a, "query")),
    capture_note_names: () => vault.notes().map((n) => n.title),
    capture_save: (a) => {
      const path = `${VAULT}/Inbox.md`;
      const before = vault.isFile(path) ? vault.read(path) : "# Inbox\n";
      vault.write(path, `${before}\n${str(a, "text")}\n`);
      return path;
    },
    capture_save_link: (a) => ({
      path: `${VAULT}/Links/${str(a, "url")}.md`,
      created: true,
      warning: null,
    }),
    // The demo has no network: the page is made up from its address.
    clip_link: (a) => {
      const saved = vault.clipLink(
        str(a, "url"),
        str(a, "folder"),
        strings(a, "tags"),
        strOrNull(a, "description"),
      );
      if (saved.created) backend.emit("vault-changed", [{ path: saved.path, kind: "create" }]);
      return { ...saved, warning: null, fetchError: null, archiving: false };
    },
    // The demo makes no archive copies.
    archive_link_again: () => [],
    capture_hide: () => null,
    capture_apply: () => null,
    capture_link_title: () => null,
    check_dead_links: () => [],
    vault_health: () => ({
      brokenLinks: [],
      orphans: [],
      duplicates: [],
      unusedAttachments: [],
      largeAttachments: [],
    }),

    // Git: a seeded history (`git.ts`), the open changes and a branch to review.
    git_vault_status: () => git.status(),
    git_repo_size: () => ({ gitBytes: 1024, largest: [] }),
    git_gitignore_missing: () => [],
    git_gitignore_add: () => [],
    git_gitignore_dismiss: () => null,
    git_vault_log: (a) => git.log(num(a, "offset"), num(a, "limit")),
    git_note_history: (a) => git.noteHistory(str(a, "path"), num(a, "offset"), num(a, "limit")),
    git_note_version: (a) => git.noteVersion(str(a, "path"), strOrNull(a, "rev")),
    git_changes_between: (a) => git.changesBetween(str(a, "from"), strOrNull(a, "to")),
    git_rev_at: (a) => git.revAt(num(a, "time")),
    git_deleted_notes: (a) => git.deletedNotes(num(a, "commits")),
    git_recent_notes: (a) => git.recentNotes(num(a, "commits"), num(a, "limit")),
    git_review_branches: (a) => git.reviewBranches(str(a, "prefix")),
    git_review_changes: (a) => git.reviewChanges(str(a, "rev")),
    git_review_hunks: (a) => git.reviewHunks(str(a, "tip"), str(a, "path")),
    git_review_finish: (a) =>
      git.reviewFinish(
        str(a, "branch"),
        (a?.["decisions"] ?? []) as Parameters<DemoGit["reviewFinish"]>[1],
        a?.["deleteBranch"] === true,
      ),
    git_review_state_load: (a) => git.reviewStateLoad(str(a, "branch")),
    git_review_state_save: (a) => git.reviewStateSave(str(a, "branch"), strOrNull(a, "content")),
    git_vault_commit: (a) =>
      git.commit(strOrNull(a, "message"), a?.["paths"] ? strings(a, "paths") : null),
    git_vault_sync: () => git.sync(),
    conflict_pair: () => git.conflictPair(),
    resolve_conflict: (a) => str(a, "path"),
    git_token_status: (a) => tokens.has(str(a, "host")),
    git_token_set: (a) => void tokens.add(str(a, "host")),
    git_token_delete: (a) => void tokens.delete(str(a, "host")),
    git_set_hosts: () => null,

    // Workspaces: kept in memory; every root resolves to the demo vault.
    read_vault_workspace: () => vaultWorkspace,
    write_vault_workspace: (a) => {
      vaultWorkspace = structuredClone(a?.["workspace"] as Workspace);
    },
    workspace_list: () => [...workspaces.keys()].sort(),
    workspace_load: (a) => {
      const workspace = workspaces.get(str(a, "name"));
      if (!workspace) throw `No such workspace: ${str(a, "name")}`;
      return workspace;
    },
    workspace_save: (a) => {
      const workspace = a?.["workspace"] as Workspace;
      workspaces.set(workspace.name, structuredClone(workspace));
    },
    workspace_delete: (a) => void workspaces.delete(str(a, "name")),
    workspace_add_root: (a) => {
      const workspace = structuredClone(a?.["workspace"] as Workspace);
      const path = str(a, "path");
      workspace.roots.push({ path, name: path.slice(path.lastIndexOf("/") + 1), kind: "folder" });
      return workspace;
    },
    workspace_variable_choices: () => [],
    workspace_rename_root: (a) => {
      const workspace = structuredClone(a?.["workspace"] as Workspace);
      const path = str(a, "path");
      const name = str(a, "name").trim();
      if (!name || /[:[\]|#^]/.test(name)) throw `"${name}" is not a valid root name`;
      if (
        workspace.roots.some((r) => r.path !== path && r.name.toLowerCase() === name.toLowerCase())
      )
        throw `another root is called "${name}" already`;
      const root = workspace.roots.find((r) => r.path === path);
      if (!root) throw `${path}: not a root of this workspace`;
      root.name = name;
      return workspace;
    },
    locations_list: () => structuredClone(locations),
    locations_set: (a) => {
      const name = str(a, "name").trim();
      const path = str(a, "path").trim();
      const previous = strOrNull(a, "previous");
      if (!/^[\p{L}\p{N}_]+$/u.test(name)) throw `"${name}" is no variable name`;
      if (["home", "documents", "onedrive", "icloud"].includes(name.toLowerCase())) {
        throw `$${name} is a built-in variable and cannot be redefined`;
      }
      if (previous !== name && name in locations.variables) throw `$${name} exists already`;
      if (!path.startsWith("/")) throw `"${path}" is not an absolute path`;
      const variables = Object.fromEntries(
        Object.entries(locations.variables).filter(([n]) => n !== previous),
      );
      locations = { ...locations, variables: { ...variables, [name]: path } };
      return structuredClone(locations);
    },
    locations_remove: (a) => {
      const variables = Object.fromEntries(
        Object.entries(locations.variables).filter(([n]) => n !== str(a, "name")),
      );
      locations = { ...locations, variables };
      return structuredClone(locations);
    },
    locations_choose_onedrive: (a) => {
      const path = strOrNull(a, "path");
      locations = path ? { ...locations, onedrive: path } : { variables: locations.variables };
      return structuredClone(locations);
    },
    workspace_resolve_links: (a) =>
      strings(a, "targets").map((target) => {
        const path = vault.resolve(target);
        return path ? { root: VAULT, path } : null;
      }),
    workspace_index: () => null,
    workspace_notes: () =>
      vault.notes().map((note) => ({ ...note, root: "Notes", rootPath: VAULT })),
    search_workspace: (a) =>
      vault.search(str(a, "query")).map((hit) => ({ ...hit, root: "Notes", rootPath: VAULT })),

    vault_graph: () => ({ roots: [{ name: "Notes", path: VAULT }], ...vault.graph() }),
    graph_matches: (a) => vault.matching(str(a, "query")).map((path) => ({ root: 0, path })),

    mind_map: (a) => {
      const start = a?.["start"] as MindMapStart;
      return vault.mindMap(start, num(a, "depth"));
    },

    // "New vault…": the built-in profiles and the preview; the demo has no disk to create one on.
    vault_profiles: () => DEMO_PROFILES,
    vault_create_from_profiles: (a) => {
      if (a?.["dryRun"] !== true) throw "The demo cannot create a vault: it has no disk.";
      return previewProfiles(strings(a, "profiles"), str(a, "language"));
    },

    // Terminal: a session that echoes what is typed; `shell.ts` answers the few commands it knows.
    terminal_open: () => {
      const id = nextSession++;
      sessions.set(id, "");
      return id;
    },
    terminal_preset_check: () => null,
    // The demo starts no agent, so none counts as installed: the first tab is the echoing shell (#1361).
    terminal_presets_installed: () => [],
    // A skill run opens the same echoing session: the demo starts no agent (#1123).
    terminal_open_skill: () => {
      const id = nextSession++;
      sessions.set(id, "");
      return id;
    },
    terminal_skill_check: () => null,
    terminal_attach: (a) => {
      const id = num(a, "id");
      queueMicrotask(() => backend.emit(`terminal-output-${id}`, { data: toBase64(PROMPT) }));
    },
    terminal_write: (a) => {
      const id = num(a, "id");
      const typed = str(a, "data");
      let line = sessions.get(id) ?? "";
      let out = "";
      for (const ch of typed) {
        if (ch === "\r") {
          out += `\r\n${shellOutput(line, vault)}${PROMPT}`;
          line = "";
        } else if (ch === "\x7f") {
          if (line) out += "\b \b";
          line = line.slice(0, -1);
        } else {
          out += ch;
          line += ch;
        }
      }
      sessions.set(id, line);
      backend.emit(`terminal-output-${id}`, { data: toBase64(out) });
    },
    terminal_resize: () => null,
    terminal_close: (a) => {
      const id = num(a, "id");
      sessions.delete(id);
      backend.emit(`terminal-exit-${id}`, null);
    },
  });
  return { backend, vault };
}
