import { basename } from "../markdown/paths";

/** A file or folder of the vault, as plugins see it; it stays the same object when it is renamed. */
export abstract class TAbstractFile {
  name = "";
  parent: TFolder | null = null;

  /** `path` is relative to the vault; `/` for the vault itself. */
  constructor(public path: string) {
    this.setPath(path);
  }

  /** Only the `PluginVault` calls it. */
  setPath(path: string): void {
    this.path = path;
    this.name = basename(path);
  }
}

export class TFile extends TAbstractFile {
  /** The name without its extension. */
  get basename(): string {
    const dot = this.name.lastIndexOf(".");
    return dot > 0 ? this.name.slice(0, dot) : this.name;
  }

  /** Lower case, without the dot; empty without one. */
  get extension(): string {
    const dot = this.name.lastIndexOf(".");
    return dot > 0 ? this.name.slice(dot + 1).toLowerCase() : "";
  }
}

export class TFolder extends TAbstractFile {
  readonly children: TAbstractFile[] = [];

  isRoot(): boolean {
    return this.path === "/";
  }
}
