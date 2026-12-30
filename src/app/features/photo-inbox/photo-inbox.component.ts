import { Component, DestroyRef, ElementRef, inject, output } from "@angular/core";
import { HxGroupedGroup, HxGroupedIcon, HxGroupedList, HxGroupedRow } from "@gravionlabs/helix-app";
import { HxDrawer, HxFileUpload, HxListRow } from "@gravionlabs/helix-ui";

import { detectPlatform } from "../../core/appearance/appearance-core";
import { collectAttached, photoName } from "../../core/editor/attachment-core";
import { PhotoInboxService } from "../../core/editor/photo-inbox.service";
import { backend } from "../../core/file/backend";
import type { Attached } from "../../core/file/backend";
import { commandErrorMessage } from "../../core/i18n/command-error";
import { pluralForm } from "../../core/i18n/ui-locale";
import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";

/**
 * The hidden file input of *Photo to inbox* (#1396) and what is done with the picked photos. It is outside
 * the drawer of the phone layout: a drawer that closes while the picker is open must not take the input
 * with it, and the palette and the shortcuts open it in the desktop layout too.
 *
 * On Android the file chooser of the WebView opens the camera or the gallery, never both, so a sheet asks
 * which one first (#1538).
 */
@Component({
  selector: "app-photo-inbox",
  imports: [
    HxDrawer,
    HxFileUpload,
    HxGroupedGroup,
    HxGroupedIcon,
    HxGroupedList,
    HxGroupedRow,
    HxListRow,
  ],
  templateUrl: "./photo-inbox.component.html",
  styleUrl: "./photo-inbox.component.css",
})
export class PhotoInboxComponent {
  private readonly drawer = inject(MobileDrawerService);
  private readonly workspace = inject(WorkspaceService);
  protected readonly photoInbox = inject(PhotoInboxService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  readonly failed = output<string>();
  readonly warned = output<string>();

  constructor() {
    const host = this.host;
    // On iOS the picker offers the camera and the photo library.
    const detachScanner = this.photoInbox.attachScanner(() => void this.scanDocument());
    const detach = this.photoInbox.attach(() => {
      if (detectPlatform(navigator.userAgent) !== "android") return this.input()?.click();
      // The sheet would open over the drawer the command can come from.
      this.drawer.close();
      this.photoInbox.choosing.set(true);
    });
    // The upload component drops a file that is no image and only says so inside itself, which is
    // hidden. Captured, because it empties the input in its own listener.
    const rejected = (event: Event): void => this.reportRejected(event);
    host.addEventListener("change", rejected, { capture: true });
    inject(DestroyRef).onDestroy(() => {
      detach();
      detachScanner();
      host.removeEventListener("change", rejected, { capture: true });
    });
  }

  private input(): HTMLInputElement | null {
    return this.host.querySelector<HTMLInputElement>("input[type=file]");
  }

  /**
   * A row of the Android sheet: opens the camera or the gallery, in the tap on the row itself.
   * The attribute "capture" asks for the camera and is read when the input is clicked.
   */
  protected choose(source: "camera" | "gallery"): void {
    const input = this.input();
    if (source === "camera") input?.setAttribute("capture", "environment");
    input?.click();
    input?.removeAttribute("capture");
    this.photoInbox.choosing.set(false);
  }

  /** Names each picked file that the `accept="image/*"` of the upload component drops. */
  private reportRejected(event: Event): void {
    for (const file of (event.target as HTMLInputElement).files ?? []) {
      if (file.type.toLowerCase().startsWith("image/")) continue;
      this.failed.emit(
        $localize`:@@mobile.photo.rejected:${file.name}:name: was not saved: it is not recognized as an image.`,
      );
    }
  }

  /**
   * Writes the picked photos into the inbox one by one and says how many arrived. A photo that fails is
   * named and does not stop the ones after it.
   */
  protected async savePhotos(files: File[]): Promise<void> {
    this.drawer.close();
    const saved: Attached[] = [];
    for (const file of files) {
      try {
        const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
        saved.push(await backend.saveToInbox(photoName(new Date()), bytes));
      } catch (err) {
        this.failed.emit(
          $localize`:@@mobile.photo.failed:${file.name}:name: was not saved: ${commandErrorMessage(err)}:reason:`,
        );
      }
    }
    const count = saved.length;
    await this.report(
      saved,
      pluralForm(count) === "one"
        ? $localize`:@@mobile.photo.saved.one:${count}:count: photo saved to the inbox`
        : $localize`:@@mobile.photo.saved.other:${count}:count: photos saved to the inbox`,
    );
  }

  /**
   * Scans pages with the document camera of iOS into the inbox (#1399), one image per page, and says how
   * many arrived. A cancel says nothing; a failure says why.
   */
  protected async scanDocument(): Promise<void> {
    this.drawer.close();
    let saved: Attached[] | null;
    try {
      saved = await backend.scanDocument();
    } catch (err) {
      this.failed.emit(
        $localize`:@@mobile.scan.failed:The scan was not saved: ${commandErrorMessage(err)}:reason:`,
      );
      return;
    }
    if (saved === null) return;
    const count = saved.length;
    await this.report(
      saved,
      pluralForm(count) === "one"
        ? $localize`:@@mobile.scan.saved.one:${count}:count: page saved to the inbox`
        : $localize`:@@mobile.scan.saved.other:${count}:count: pages saved to the inbox`,
    );
  }

  /** Names the files that were not shrunk, says what arrived and shows them in the tree. */
  private async report(saved: Attached[], message: string): Promise<void> {
    if (saved.length === 0) return;
    for (const warning of collectAttached(saved).warnings) this.failed.emit(warning);
    this.warned.emit(message);
    await this.workspace.reloadTree().catch(() => undefined);
  }
}
