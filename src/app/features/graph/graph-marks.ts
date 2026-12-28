// The small shapes the Graph tab keeps about its names, the ring of the open note and the pointer.

/** The name of a note, placed below its node. */
export interface NodeName {
  readonly key: string;
  readonly title: string;
  readonly x: number;
  readonly y: number;
}

/** The ring around the note of a local graph. */
export interface Mark {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

/** A pointer that moved further than this many pixels drags instead of clicking. */
export const DRAG_THRESHOLD = 4;

export interface Press {
  readonly id: number;
  button: number;
  x: number;
  y: number;
  dragged: boolean;
}
