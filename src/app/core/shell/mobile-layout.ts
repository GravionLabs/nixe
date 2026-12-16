import type { Platform } from "../appearance/appearance-core";

/** Windows narrower than this (CSS px) get the phone layout: a bottom bar instead of the toolbar. */
export const MOBILE_BREAKPOINT = 600;

/** The phone layout (#122) applies on iOS, on Android and on a narrow window; the desktop layout everywhere else. */
export function isMobileLayout(windowWidth: number, platform: Platform): boolean {
  return platform === "ios" || platform === "android" || windowWidth < MOBILE_BREAKPOINT;
}
