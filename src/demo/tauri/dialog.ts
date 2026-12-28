// Replaces `@tauri-apps/plugin-dialog` in the `demo` build: a dialog answers as if it was cancelled.
// A test that needs another answer sets `window.__demoDialog` before the call.
declare global {
  interface Window {
    __demoDialog?: { open?: string | null; save?: string | null; ask?: boolean; asked?: string[] };
  }
}

// The types of the plugin that the app imports: the `demo` build resolves the module to this file.
export interface OpenDialogOptions {
  title?: string;
  filters?: { name: string; extensions: string[] }[];
  defaultPath?: string;
  multiple?: boolean;
  directory?: boolean;
  recursive?: boolean;
  canCreateDirectories?: boolean;
}
export type SaveDialogOptions = Pick<
  OpenDialogOptions,
  "title" | "filters" | "defaultPath" | "canCreateDirectories"
>;
export interface ConfirmDialogOptions {
  title?: string;
  kind?: "info" | "warning" | "error";
  okLabel?: string;
  cancelLabel?: string;
}
export type OpenDialogReturn<T extends OpenDialogOptions> = T["multiple"] extends true
  ? string[] | null
  : string | null;

export function open<T extends OpenDialogOptions>(options?: T): Promise<OpenDialogReturn<T>> {
  const path = window.__demoDialog?.open ?? null;
  const chosen = options?.multiple === true && path !== null ? [path] : path;
  return Promise.resolve(chosen as OpenDialogReturn<T>);
}
export const save = (_options?: SaveDialogOptions): Promise<string | null> =>
  Promise.resolve(window.__demoDialog?.save ?? null);
export const ask = (
  message: string,
  _options?: string | ConfirmDialogOptions,
): Promise<boolean> => {
  window.__demoDialog?.asked?.push(message);
  return Promise.resolve(window.__demoDialog?.ask ?? false);
};
