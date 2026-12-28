import type {
  ConfirmDialogOptions,
  OpenDialogOptions,
  OpenDialogReturn,
  SaveDialogOptions,
} from "@tauri-apps/plugin-dialog";

import type { DialogService } from "../app/core/dialog/dialog.service";
import type { OpenerService } from "../app/core/dialog/opener.service";

/**
 * Stands in for `DialogService`: `{ provide: DialogService, useValue: new DialogFake() }`. Until a
 * spec sets an answer, a question gets no and a file dialog is cancelled.
 */
export class DialogFake implements DialogService {
  /** The answer of `ask`: yes or no. */
  yes = false;
  /** The answer of `open` and `save`: the chosen path, or null for a cancel. */
  path: string | null = null;

  readonly asked: { message: string; options?: string | ConfirmDialogOptions }[] = [];
  readonly opened: (OpenDialogOptions | undefined)[] = [];
  readonly saved: (SaveDialogOptions | undefined)[] = [];

  ask(message: string, options?: string | ConfirmDialogOptions): Promise<boolean> {
    this.asked.push({ message, options });
    return Promise.resolve(this.yes);
  }

  open<T extends OpenDialogOptions>(options?: T): Promise<OpenDialogReturn<T>> {
    this.opened.push(options);
    const chosen = options?.multiple && this.path !== null ? [this.path] : this.path;
    return Promise.resolve(chosen as OpenDialogReturn<T>);
  }

  save(options?: SaveDialogOptions): Promise<string | null> {
    this.saved.push(options);
    return Promise.resolve(this.path);
  }
}

/** Stands in for `OpenerService` and records the urls the app wanted to open. */
export class OpenerFake implements OpenerService {
  readonly urls: string[] = [];

  openUrl(url: string | URL): Promise<void> {
    this.urls.push(String(url));
    return Promise.resolve();
  }
}
