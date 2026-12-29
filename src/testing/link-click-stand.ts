import { OpenerService } from "../app/core/dialog/opener.service";
import { DocumentService } from "../app/core/file/document.service";
import { EpubTabsService } from "../app/core/epub/epub-tabs.service";
import { LinkClickService } from "../app/core/links/link-click.service";
import { ReaderTabsService } from "../app/core/links/reader-tabs.service";
import { PdfTabsService } from "../app/core/pdf/pdf-tabs.service";
import { SearchService } from "../app/core/index/search.service";
import { ShellService } from "../app/core/shell/shell.service";
import { TabsService } from "../app/core/tabs/tabs.service";
import { VaultOpsService } from "../app/core/workspace/vault-ops.service";
import { WorkspaceService } from "../app/core/workspace/workspace.service";
import { WorkspacesService } from "../app/core/workspace/workspaces.service";

/** The link handler for a stand-in component: its services are the members of `self`. */
export function linkClicksOf(self: Record<string, unknown>): LinkClickService {
  const members = new Map<unknown, string>([
    [DocumentService, "doc"],
    [TabsService, "tabs"],
    [ReaderTabsService, "readers"],
    [ShellService, "shell"],
    [SearchService, "search"],
    [WorkspaceService, "workspace"],
    [WorkspacesService, "workspaces"],
    [VaultOpsService, "ops"],
  ]);
  const links = Object.create(LinkClickService.prototype);
  links.injector = { get: (token: unknown) => self[members.get(token)!] };
  links.opener = new OpenerService();
  return links as LinkClickService;
}

/** The opener of books and PDFs for a stand-in component: `self.books` and `self.pdfs` open them. */
export function readerTabsOf(self: Record<string, unknown>): ReaderTabsService {
  const members = new Map<unknown, string>([
    [EpubTabsService, "books"],
    [PdfTabsService, "pdfs"],
  ]);
  const readers = Object.create(ReaderTabsService.prototype);
  readers.injector = { get: (token: unknown) => self[members.get(token)!] };
  return readers as ReaderTabsService;
}

/** A click on a wikilink to `target`, as `onClick` of a component sees it. */
export function wikilinkClick(target: string) {
  const a = document.createElement("a");
  a.className = "wikilink";
  a.setAttribute("data-target", target);
  return { target: a, preventDefault: () => {}, metaKey: false, ctrlKey: false };
}
