import { Injectable, Injector, inject } from "@angular/core";

import { OpenerService } from "../dialog/opener.service";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { highlightIdOf } from "../highlights/highlight-link";
import { commandErrorMessage } from "../i18n/command-error";
import { SearchService } from "../index/search.service";
import { classifyHref, resolveLocalLink } from "../markdown/link-resolver";
import { slugify } from "../markdown/markdown-renderer";
import {
  isMarkdownPath,
  isPdfPath,
  isReaderPath,
  isRemoteEpubUrl,
  joinPath,
} from "../markdown/paths";
import { parseWikilinkTarget, resolveWikilink } from "../markdown/wikilink-resolver";
import { ShellService } from "../shell/shell.service";
import { TabsService } from "../tabs/tabs.service";
import { vaultRelative } from "../terminal/note-reference";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { wikiTargetOf } from "./link-targets";

/** What differs between the places that show rendered Markdown. */
export interface LinkClickContext {
  /** Absolute path of the Markdown file the link is written in; null: relative links open nothing. */
  from: string | null;
  notify: (message: string) => void;
  /** A link to a heading; without it the heading is scrolled to in the clicked Markdown. */
  jumpToAnchor?: (anchor: string) => void;
  /**
   * The reading view: a wikilink without a target creates the note, a web book opens in the reader
   * and a local file that the app cannot show opens in the application of the system. Elsewhere a
   * link opens only a note or a book or PDF tab, or a web or mail address.
   */
  readingView?: boolean;
  /** Before a link opens a tab (the hover preview closes). */
  beforeOpen?: () => void;
}

/**
 * The one handler of link clicks in rendered Markdown: notes open in a tab, web links in the system
 * browser, nothing navigates the webview.
 */
@Injectable({ providedIn: "root" })
export class LinkClickService {
  private readonly opener = inject(OpenerService);
  private readonly injector = inject(Injector);

  // Read at the click only: a place that shows Markdown does not start these services.
  private get doc(): DocumentService {
    return this.injector.get(DocumentService);
  }
  private get tabs(): TabsService {
    return this.injector.get(TabsService);
  }
  private get shell(): ShellService {
    return this.injector.get(ShellService);
  }
  private get workspace(): WorkspaceService {
    return this.injector.get(WorkspaceService);
  }
  private get workspaces(): WorkspacesService {
    return this.injector.get(WorkspacesService);
  }
  private get ops(): VaultOpsService {
    return this.injector.get(VaultOpsService);
  }
  private get search(): SearchService {
    return this.injector.get(SearchService);
  }

  /** Handles a click on (or inside) a link; other clicks are left alone. */
  async handle(event: Event, context: LinkClickContext): Promise<void> {
    const link = (event.target as Element).closest("a");
    if (!link) return;
    // Before the first await: the webview must never follow the link itself.
    event.preventDefault();
    const newTab = !!((event as MouseEvent).metaKey || (event as MouseEvent).ctrlKey);
    try {
      await this.follow(link, newTab, context);
    } catch (err) {
      context.notify(commandErrorMessage(err));
    }
  }

  private async follow(link: Element, newTab: boolean, context: LinkClickContext): Promise<void> {
    if (link.classList.contains("tag")) {
      const name = link.getAttribute("data-tag") ?? link.textContent?.replace(/^#/, "") ?? "";
      if (name) {
        this.shell.show("search");
        this.search.openWith(`tag:#${name}`);
        this.search.remember(`tag:#${name}`);
      }
      return;
    }

    const jump = context.jumpToAnchor ?? ((anchor: string) => this.scrollWithin(link, anchor));
    const wikiTarget = wikiTargetOf(link);
    if (wikiTarget !== null) {
      await this.openWikilink(wikiTarget, newTab, context, jump);
      return;
    }

    const href = classifyHref(link.getAttribute("href"));
    switch (href.kind) {
      case "anchor":
        jump(href.anchor);
        break;
      case "external":
        if (context.readingView && isRemoteEpubUrl(href.url))
          await this.openReader(href.url, null, context);
        else await this.opener.openUrl(href.url);
        break;
      case "local": {
        const from = context.from;
        if (!from) {
          context.notify($localize`:@@viewer.error.noFile:No file is open.`);
          return;
        }
        const resolved = await this.resolveFile(href, from);
        if (!resolved) this.notFound(href.path, context);
        else if (isMarkdownPath(resolved))
          await this.openNote(resolved, href.anchor, newTab, context);
        else if (isReaderPath(resolved)) await this.openReader(resolved, href.anchor, context);
        else await this.openFile(resolved, context);
        break;
      }
    }
  }

  /** The file that a local link of the note `from` leads to. */
  resolveFile(link: { path: string; fileUrl?: boolean }, from: string): Promise<string | null> {
    return resolveLocalLink(link.path, {
      currentFile: from,
      wikiRoot: this.doc.wikiRoot() ?? from,
      exists: backend.isFile,
      vault: link.fileUrl
        ? null
        : { root: this.workspace.vaultRoot(), files: this.workspace.vaultFiles() },
    });
  }

  private async openWikilink(
    target: string,
    newTab: boolean,
    context: LinkClickContext,
    jump: (anchor: string) => void,
  ): Promise<void> {
    const { note, heading } = parseWikilinkTarget(target);
    if (!note) {
      if (heading) jump(heading);
      return;
    }
    const other = await this.workspaces.resolveLink(target, context.from);
    if (other) {
      if (isReaderPath(other)) await this.openReader(other, heading, context);
      else if (context.readingView || isMarkdownPath(other))
        await this.openNote(other, heading, newTab, context);
      return;
    }
    // A book or a PDF that is not there is no note to create.
    if (isReaderPath(note) && other === null) {
      this.notFound(note, context);
      return;
    }
    const root = this.workspace.vaultRoot();
    const files = this.workspace.vaultFiles();
    if (!root || !files) return;
    // The link resolves from its note, as the index resolves it.
    const source = vaultRelative(root, context.from);
    const resolved = other === undefined ? resolveWikilink(target, files, source) : null;
    if (!resolved) {
      if (isReaderPath(note) || !context.readingView) this.notFound(note, context);
      else await this.ops.createNoteForLink(target, context.from);
      return;
    }
    const path = joinPath(root, resolved);
    if (isReaderPath(path)) await this.openReader(path, heading, context);
    else if (!isMarkdownPath(path)) await this.openFile(path, context);
    else await this.openNote(path, heading, newTab, context);
  }

  /** Only the reading view hands a file to the application of the system. */
  private async openFile(path: string, context: LinkClickContext): Promise<void> {
    if (context.readingView) await backend.openFile(path);
  }

  private notFound(path: string, context: LinkClickContext): void {
    context.notify($localize`:@@viewer.error.fileNotFound:File not found: ${path}:path:`);
  }

  /** Opens a note in this tab, or in a new one (⌘/Ctrl+click). */
  private async openNote(
    path: string,
    anchor: string | null,
    newTab: boolean,
    context: LinkClickContext,
  ): Promise<void> {
    context.beforeOpen?.();
    if (newTab) await this.tabs.openInNewTab(path, { anchor });
    else await this.tabs.openPreview(path, { anchor });
  }

  /** Opens a PDF in the PDF tab and an EPUB book (also one on the web) in the reader tab. */
  private async openReader(
    path: string,
    fragment: string | null,
    context: LinkClickContext,
  ): Promise<void> {
    context.beforeOpen?.();
    const highlight = highlightIdOf(fragment);
    // The URL of a web book may end in `.pdf` (in its query): it stays a book.
    if (isPdfPath(path) && !isRemoteEpubUrl(path)) {
      await (highlight ? this.tabs.openPdf(path, { highlight }) : this.tabs.openPdf(path));
    } else {
      await (highlight ? this.tabs.openEpub(path, { highlight }) : this.tabs.openEpub(path));
    }
  }

  /** Scrolls to a heading of the Markdown that holds the link. */
  private scrollWithin(link: Element, anchor: string): void {
    const root = link.closest(".md, .markdown-body");
    for (const id of [anchor, anchor.toLowerCase(), slugify(anchor)]) {
      const el = root?.querySelector(`[id="${CSS.escape(id)}"]`);
      if (el) {
        el.scrollIntoView({ block: "start" });
        return;
      }
    }
  }
}
