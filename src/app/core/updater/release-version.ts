/**
 * The order of two versions `major.minor.patch[-pre]`, as in `commands/release.rs`: a pre-release
 * (`1.2.0-rc011`) comes before its release.
 */
function order(version: string): number[] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(-.*)?$/.exec(version);
  return match
    ? [Number(match[1]), Number(match[2]), Number(match[3]), match[4] === undefined ? 1 : 0]
    : null;
}

/** True when `version` is one the app can compare. */
export function isVersion(version: string): boolean {
  return order(version) !== null;
}

/** True when both are versions and `version` is newer than `than`. */
export function isNewerVersion(version: string, than: string): boolean {
  const a = order(version);
  const b = order(than);
  if (!a || !b) return false;
  const differs = a.findIndex((part, i) => part !== b[i]);
  return differs >= 0 && a[differs] > b[differs];
}
