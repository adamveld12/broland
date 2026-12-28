/** Small, convex pieces of a building, in metres from a nearby origin in surface axes. */
import type { Vec3 } from "../contracts.ts";

export interface Triangle {
  readonly a: Vec3;
  readonly b: Vec3;
  readonly c: Vec3;
  /** Unit outward normal, not a painted or smoothed normal. */
  readonly normal: Vec3;
  readonly part: string;
}

export interface Box {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** Closed convex volume, or an actual two-sided surface without a filled interior. */
export interface Solid extends Box {
  readonly triangles: readonly Triangle[];
  /** Overhanging roof faces are sheets, not invisible filled wedges of air. */
  readonly surfaceOnly?: boolean;
}

/** All pieces share this double-precision origin; their coordinates are small. */
export interface BuildingShape {
  readonly origin: Vec3;
  readonly solids: readonly Solid[];
}

export interface LocalContact {
  readonly point: Vec3;
  readonly normal: Vec3;
  readonly penetration: number;
  readonly part: string;
}

export interface LocalImpact extends LocalContact {
  readonly fraction: number;
  readonly startedInside: boolean;
}
