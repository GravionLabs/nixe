// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { FolderRolesService } from "../workspace/folder-roles.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { NewLinkService } from "./new-link.service";

describe("NewLinkService", () => {
  const vaultRoot = signal<string | null>("/v");
  const roles = signal<{ role: string; path: string }[]>([]);
  const folderRoles = {
    roles,
    relative: (path: string) => (path.startsWith("/v/") ? path.slice(3) : null),
  };
  let service: NewLinkService;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vaultRoot.set("/v");
    roles.set([]);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { vaultRoot } },
        { provide: FolderRolesService, useValue: folderRoles },
      ],
    });
    service = TestBed.inject(NewLinkService);
  });

  it("starts in the chosen collection, else in the links folder", () => {
    service.openCollection(null);
    expect(service.dialog()).toEqual({ folder: "Links" });
    service.close();
    service.openCollection("Recipes/Cakes");
    expect(service.dialog()).toEqual({ folder: "Links/Recipes/Cakes" });
  });

  it("opens with a URL when one is given", () => {
    service.openCollection(null, "https://example.com/a");
    expect(service.dialog()).toEqual({ folder: "Links", url: "https://example.com/a" });
  });

  it("takes the links folder of the role", () => {
    roles.set([{ role: "links", path: "Web" }]);
    expect(service.folderOf("/v/Web/Food")).toBe("Web/Food");
    expect(service.folderOf("/v/Links")).toBeNull();
    service.openCollection(null);
    expect(service.dialog()).toEqual({ folder: "Web" });
  });

  it("opens for no folder outside the links folder, hidden below it or outside the vault", () => {
    for (const path of ["/v/Work", "/v/LinksOld", "/v/Links/.archive", "/other/Links", "/v"]) {
      service.openFolder(path);
      expect(service.dialog(), path).toBeNull();
    }
    service.openFolder("/v/Links");
    expect(service.dialog()).toEqual({ folder: "Links" });
  });

  it("keeps an open dialog and opens none without a vault", () => {
    service.openCollection("A");
    service.openCollection("B");
    expect(service.dialog()).toEqual({ folder: "Links/A" });
    service.close();
    vaultRoot.set(null);
    service.openCollection(null);
    expect(service.dialog()).toBeNull();
  });
});
