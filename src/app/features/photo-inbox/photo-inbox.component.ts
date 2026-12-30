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
 * which one first (#1538). On iOS the sheet asks too (#1397): a photo of *Take photo* keeps its original in
 * the photo library before the inbox gets the shrunk copy.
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
    // The phone asks for the camera or the library first; the desktop opens the file picker.
    const detach = this.photoInbox.attach(() => {
      if (!this.asks()) return this.input()?.click();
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
      host.removeEventListener("change", rejected, { capture: true });
    });
  }

  /** Whether the command asks for the camera or the library first: on Android and iOS. */
  private asks(): boolean {
    const platform = detectPlatform(navigator.userAgent);
    return platform === "android" || platform === "ios";
  }

  /** The photos come from *Take photo* on iOS, so their original goes to the photo library first. */
  private fromCamera = false;

  private input(): HTMLInputElement | null {
    return this.host.querySelector<HTMLInputElement>("input[type=file]");
  }

  /**
   * A row of the Android sheet: opens the camera or the gallery, in the tap on the row itself.
   * The attribute "capture" asks for the camera and is read when the input is clicked.
   */
  protected choose(source: "camera" | "gallery"): void {
    const input = this.input();
    this.fromCamera = source === "camera" && detectPlatform(navigator.userAgent) === "ios";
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
    const fromCamera = this.fromCamera;
    this.fromCamera = false;
    const saved: Attached[] = [];
    let originalLost = false;
    for (const file of files) {
      try {
        const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
        if (fromCamera) {
          const photo = await backend.saveCameraPhoto(photoName(new Date()), bytes);
          originalLost ||= !photo.originalKept;
          saved.push(photo);
        } else {
          saved.push(await backend.saveToInbox(photoName(new Date()), bytes));
        }
      } catch (err) {
        this.failed.emit(
          $localize`:@@mobile.photo.failed:${file.name}:name: was not saved: ${commandErrorMessage(err)}:reason:`,
        );
      }
    }
    if (saved.length === 0) return;
    if (originalLost) {
      this.failed.emit(
        $localize`:Shown when Nixe may not add to the photo library@@mobile.photo.originalLost:The original was not kept in the photo library. Allow Nixe to add photos in the iOS settings.`,
      );
    }
    for (const warning of collectAttached(saved).warnings) this.failed.emit(warning);
    const count = saved.length;
    this.warned.emit(
      pluralForm(count) === "one"
        ? $localize`:@@mobile.photo.saved.one:${count}:count: photo saved to the inbox`
        : $localize`:@@mobile.photo.saved.other:${count}:count: photos saved to the inbox`,
    );
    await this.workspace.reloadTree().catch(() => undefined);
  }
}
