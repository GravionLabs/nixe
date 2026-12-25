import { signal } from "@angular/core";
import { vi } from "vitest";

import { TREE_SORTS } from "../../core/workspace/tree-model";
import type { TreeNode } from "../../core/workspace/workspace.service";

export function node(name: string, kind: "dir" | "file", depth = 0, expanded = false): TreeNode {
  const path = `/v/${name}`;
  return {
    name,
    dirPath: kind === "dir" ? path : null,
    filePath: kind === "file" ? path : null,
    hasOrder: false,
    modified: 0,
    depth,
    expanded: signal(expanded),
    children: signal(null),
  };
}

export function key(name: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent("keydown", { key: name, cancelable: true, ...init });
}

const KEYS: Record<string, string[]> = {
  "new-note": ["Ctrl", "N"],
  "new-folder": ["Ctrl", "Shift", "N"],
  "toggle-editor": ["Ctrl", "E"],
};

/** The folder roles of the sidebar specs: `/v/alpha` is the inbox. */
export function rolesMock() {
  return {
    roleOf: vi.fn((path: string) =>
      path === "/v/alpha"
        ? { role: "inbox", path: "alpha", description: null, missing: false }
        : null,
    ),
    tooltip: (r: { role: string }) => `Folder role: ${r.role}`,
    roles: signal<{ role: string; path: string }[]>([]),
    relative: (path: string) => path.slice(3),
    openDialog: vi.fn(),
    remove: vi.fn(),
  };
}

/** The workspace of the sidebar specs: the vault `/v` with `rows` shown. */
export function workspaceMock(rows: TreeNode[]) {
  const workspace = {
    visible: signal(rows),
    filteredRows: signal<TreeNode[]>([]),
    treeFilter: signal(""),
    setTreeFilter: vi.fn(async (text: string) => workspace.treeFilter.set(text)),
    root: signal("/v"),
    vaultRoot: signal<string | null>("/v"),
    rootName: signal<string | null>("v"),
    extraRoots: signal<TreeNode[]>([]),
    toggle: vi.fn(),
    revealRequest: signal(0),
    sort: signal(TREE_SORTS[0]),
    setSort: vi.fn(),
    toggleShowAll: vi.fn(async () => {}),
    reloadTree: vi.fn(async () => {}),
  };
  return workspace;
}

/** The tabs of the sidebar specs. */
export function tabsMock() {
  return {
    openInNewTab: vi.fn(),
    openPreview: vi.fn(),
    openPinned: vi.fn(),
    openEpub: vi.fn(),
    openPdf: vi.fn(),
    openBase: vi.fn(),
    openNewBase: vi.fn(),
  };
}

export const shortcutsMock = {
  keys: (id: string) => KEYS[id] ?? [],
  display: (id: string) => (KEYS[id] ?? []).join("+"),
};

export const terminalMock = {
  canReference: (path: string | null) => path?.startsWith("/v/") === true,
  insertReference: vi.fn(async () => true),
};

/** The vault operations of the sidebar specs. */
export function opsMock() {
  return {
    trash: vi.fn(),
    move: vi.fn(),
    createFolder: vi.fn(),
    createBase: vi.fn(),
    createFolderBase: vi.fn(),
  };
}
