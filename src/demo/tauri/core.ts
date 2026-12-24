// Replaces `@tauri-apps/api/core` in the `demo` build (`tsconfig.demo.json`).
import { DemoChannel } from "../kit/backend";
import { demo } from "./instance";

export const invoke = <T>(command: string, args?: Record<string, unknown>): Promise<T> =>
  demo.backend.invoke<T>(command, args);

export { DemoChannel as Channel };

/**
 * The URL of a file under `protocol` (`asset` like Tauri's default); the demo vault has no files
 * on a disk to serve. Same signature as Tauri's, so callers that name a protocol compile here too.
 */
export const convertFileSrc = (path: string, protocol = "asset"): string =>
  `/demo-${protocol}${path.startsWith("/") ? "" : "/"}${path}`;
