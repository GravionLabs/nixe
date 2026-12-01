/** True for a path with the extension of a PDF, in any case. */
export function isPdfPath(path: string): boolean {
  return /\.pdf$/iu.test(path);
}
