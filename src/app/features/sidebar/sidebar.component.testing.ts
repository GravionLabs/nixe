import { signal } from "@angular/core";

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

export const KEYS: Record<string, string[]> = {
  "new-note": ["Ctrl", "N"],
  "new-folder": ["Ctrl", "Shift", "N"],
  "toggle-editor": ["Ctrl", "E"],
};
