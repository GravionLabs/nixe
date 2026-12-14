/** The types of the folder listing of the file tree (`list_dir`). */

export interface DirEntry {
  name: string;
  path: string;
  isDir: boolean;
  /** Directory contains an Azure DevOps `.order` file. */
  hasOrder: boolean;
  /** Last modification in milliseconds since the epoch; 0 when unknown. */
  modified: number;
}

/** What a listing of the tree leaves out, and the inbox folder it always keeps, with its images. */
export interface TreeFilter {
  hidden: string[];
  showAll: boolean;
  inbox?: { root: string; folder: string };
}
