import type { HxOs } from "@gravionlabs/helix-app";
import { detectHxOs } from "@gravionlabs/helix-tauri";

import { detectPlatform } from "./appearance-core";

/**
 * The value `providePlatform()` sets as `data-platform`: helix-tauri's `detectHxOs()` (`web` outside
 * Tauri), with the iPad, which it takes for macOS, corrected to `ios`. The correction goes away
 * when `detectHxOs()` does it itself (GravionLabs/helix#1613).
 */
export function detectAppOs(
  userAgent = navigator.userAgent,
  maxTouchPoints = navigator.maxTouchPoints ?? 0,
  tauri?: boolean,
): HxOs {
  const os = detectHxOs(userAgent, tauri);
  return os === "macos" && detectPlatform(userAgent, maxTouchPoints) === "ios" ? "ios" : os;
}
