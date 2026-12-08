// Replaces `@tauri-apps/plugin-dialog` in the `demo` build: a dialog answers as if it was cancelled.
// A test that needs another answer sets `window.__demoDialog` before the call.
declare global {
  interface Window {
    __demoDialog?: { open?: string | null; save?: string | null; ask?: boolean; asked?: string[] };
  }
}

export function open(options: { multiple: true; directory?: boolean }): Promise<string[] | null>;
export function open(options?: unknown): Promise<string | null>;
export function open(options?: unknown): Promise<string | string[] | null> {
  const path = window.__demoDialog?.open ?? null;
  const multiple = (options as { multiple?: boolean } | undefined)?.multiple === true;
  return Promise.resolve(multiple && path !== null ? [path] : path);
}
export const save = (_options?: unknown): Promise<string | null> =>
  Promise.resolve(window.__demoDialog?.save ?? null);
export const ask = (message: string, _options?: unknown): Promise<boolean> => {
  window.__demoDialog?.asked?.push(message);
  return Promise.resolve(window.__demoDialog?.ask ?? false);
};
