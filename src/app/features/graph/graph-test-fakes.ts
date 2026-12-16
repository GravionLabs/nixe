// Fakes of the specs of the Graph tab; without Angular and vitest, so they build with the app.
import type { VaultGraph } from "../../core/file/backend";
import type { LayoutPortFactory } from "../../core/graph/graph-layout";
import type { LayoutCommand, LayoutMessage } from "../../core/graph/graph-layout-core";

export const note = (path: string) => ({
  root: 0,
  path,
  title: path,
  kind: "note" as const,
  tags: [],
});
export const vault = (paths: string[], edges: [number, number][] = []): VaultGraph => ({
  roots: [{ path: "/v", name: "v" }],
  nodes: paths.map(note),
  edges,
});

/** The system asks for reduced motion. */
export const reduceMotion = () => {
  window.matchMedia = ((query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)",
  })) as typeof window.matchMedia;
};

/** A layout thread that answers only when the test says so. */
export class FakeThread {
  readonly commands: LayoutCommand[] = [];
  open = 0;
  private receive: ((message: LayoutMessage) => void) | null = null;

  readonly factory: LayoutPortFactory = (receive) => {
    this.receive = receive;
    this.open++;
    return {
      send: (command) => this.commands.push(command),
      close: () => this.open--,
    };
  };

  get last() {
    return this.commands.at(-1) as Extract<LayoutCommand, { type: "start" }>;
  }

  answer(positions: number[]): void {
    this.tick(positions);
    this.rest();
  }

  tick(positions: number[]): void {
    this.receive!({ type: "tick", run: this.run, positions: new Float32Array(positions) });
  }

  rest(): void {
    this.receive!({ type: "rest", run: this.run });
  }

  /** The run of the newest command, which the layout listens to. */
  private get run(): number {
    return this.commands.at(-1)!.run;
  }
}
