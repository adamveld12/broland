/** What every tree grower is given. */
import type { MeshBuilder } from "../builder.ts";

export interface Grow {
  b: MeshBuilder;
  rand: () => number;
  /** Height in metres. */
  h: number;
  /** The middle distance mesh, at most a quarter of the triangles. */
  far: boolean;
}

export type Grower = (grow: Grow) => void;
