// @vitest-environment jsdom
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve("")) }));

import type { VaultChange } from "../file/backend";
import { NoteEditService } from "../file/note-edit.service";
import { IndexService } from "../index/index.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { PluginVault } from "./plugin-vault";

describe("plugin vault links", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("follows a file that was created, renamed or deleted", async () => {
    let emit: (changes: VaultChange[]) => void = () => {};
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal("/v"), vaultFiles: signal(["Home.md"]) },
        },
        {
          provide: IndexService,
          useValue: {
            onChanges: (listener: typeof emit) => {
              emit = listener;
              return () => {};
            },
          },
        },
        { provide: NoteEditService, useValue: {} },
        { provide: VaultOpsService, useValue: {} },
      ],
    });
    const plugins = TestBed.inject(PluginVault);
    const detach = plugins.attach();
    const { metadataCache } = plugins.api((undo) => undo);
    const dest = (link: string) => metadataCache.getFirstLinkpathDest(link, "Home.md")?.path;
    const change = async (next: VaultChange) => {
      emit([next]);
      for (let i = 0; i < 20; i++) await Promise.resolve();
    };

    expect(dest("New")).toBeUndefined();
    await change({ path: "b/New.md", kind: "create" });
    expect(dest("New")).toBe("b/New.md");
    // A file that was in the list already moves and keeps its name.
    await change({ path: "c/Home.md", kind: "rename", from: "Home.md" });
    expect(dest("Home")).toBe("c/Home.md");
    await change({ path: "b/Other.md", kind: "rename", from: "b/New.md" });
    expect(dest("New")).toBeUndefined();
    expect(dest("Other")).toBe("b/Other.md");
    await change({ path: "b/Other.md", kind: "remove" });
    expect(dest("Other")).toBeUndefined();
    detach();
  });
});
