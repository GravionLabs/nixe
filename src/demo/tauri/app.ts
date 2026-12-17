// Replaces `@tauri-apps/api/app` in the `demo` build.
export const getVersion = (): Promise<string> => Promise.resolve("0.0.0-demo");
export const onBackButtonPress = (_handler: () => void): Promise<{ unregister(): Promise<void> }> =>
  Promise.resolve({ unregister: () => Promise.resolve() });
