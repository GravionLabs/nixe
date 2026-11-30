import { getHxPlatform, getHxPlatformKind } from "@gravionlabs/helix-desktop";

/** Agent scripts need processes, which iOS cannot start (ADR 0011): desktop only. */
export function scriptsSupported(): boolean {
  return getHxPlatformKind(getHxPlatform()) !== "mobile";
}
