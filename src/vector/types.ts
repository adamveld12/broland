import type { Vec3 } from "../contracts.ts";
import type { RoadProfile } from "../roads/profile.ts";

/**
 * Vector features that shape the terrain, after Bruneton and Neyret 2008,
 * "Real-time rendering and editing of vector-based terrains".
 *
 * Positions are unit directions in surface axes, 64-bit. Lengths are metres.
 */
export type FeatureId = number;
export type CurveKind = "river" | "road";

export interface VectorNode {
  readonly id: FeatureId;
  readonly position: Vec3;
}

/**
 * Cubic Bezier spline between two nodes. Rivers run from `from` to `to`.
 * `controls` holds the points between the nodes: two handles per cubic piece,
 * with a shared joint between pieces, so its length is 3 * pieces - 1.
 */
export interface VectorCurve {
  readonly id: FeatureId;
  readonly kind: CurveKind;
  readonly from: FeatureId;
  readonly to: FeatureId;
  readonly controls: readonly Vec3[];
  /** Full width of the water or roadway. */
  readonly width: number;
  /** Full width including banks or roadsides. */
  readonly footprintWidth: number;
  /** What a road is across; every road has one. */
  readonly profile?: RoadProfile;
  /** The town whose street this is. */
  readonly town?: number;
  /** Longest piece it is built in, metres, for a straight street; missing means as its width asks. */
  readonly step?: number;
  /** A side street: left out of tiles so large that it would hardly show, for which it keeps close to the ground. */
  readonly minor?: boolean;
  /** The town whose streets cut this piece from a longer road, which is not one of its streets. */
  readonly cut?: number;
}

/** A curve with where it starts and ends, so that it can be put back when its nodes are gone. */
export interface PlacedCurve {
  readonly curve: VectorCurve;
  readonly start: Vec3;
  readonly end: Vec3;
}

/** What a town does to the ground around it: plants keep off its buildings, and trees thin out between them. */
export interface TownGround {
  /** On the sea-level sphere, metres, with the radius around all of it. */
  readonly centre: Vec3;
  readonly radius: number;
  /** Tangent axes at the centre. */
  readonly e1: Vec3;
  readonly e2: Vec3;
  /** The closed line around the buildings, flat xyz on the sea-level sphere, metres. */
  readonly clearing: Float64Array;
  /** Share of the trees kept inside it. */
  readonly trees: number;
  /** Buildings, FOOTPRINT numbers each: x and y along e1 and e2 from the centre, the cosine and sine of the yaw there, half the width, half the depth. */
  readonly footprints: Float64Array;
  /** Yards and fields, PLOT numbers each: as a footprint, then the index of its kind in PLOTS of src/towns/types.ts and its seed. */
  readonly plots: Float64Array;
}
export const FOOTPRINT = 6;
export const PLOT = 8;

/** A lake, or an island where `island` is set. The outline is a closed spline: 3 points per piece. */
export interface VectorArea {
  readonly id: FeatureId;
  readonly outline: readonly Vec3[];
  readonly island: boolean;
  /** Width of the bank outside the outline; an island drawn or changed by hand gets what reaches the bottom. */
  readonly bankWidth: number;
  /** How high an island rises above the water around it, metres. */
  readonly height?: number;
}

/** A curve refined to a polyline, with the height profile that the terrain follows. */
export interface ResolvedCurve {
  readonly curve: VectorCurve;
  readonly points: readonly Vec3[];
  /** Distance along the curve at each point, metres. */
  readonly u: Float64Array;
  /** Water or road surface above sea level at each point. Never rises along a river. */
  readonly z: Float64Array;
  /** Water depth in the middle of the channel; 0 for roads. */
  readonly depth: number;
  /** Points where a river runs under the land, out of sight; absent if it never does. */
  readonly buried?: Uint8Array;
  /** Volume flow, m³/s, conserved at junctions; 0 for roads. */
  readonly flow: number;
}

export interface ResolvedArea {
  readonly area: VectorArea;
  readonly points: readonly Vec3[];
  /** Water surface above sea level; for an island, that of the water around it. */
  readonly z: number;
  /** A lake that a river draws down under the land. */
  readonly buried?: boolean;
}

/** The first id of hand-made features, above every procedural one. */
export const FIRST_USER_ID = 2 ** 40;

export interface VectorRegion {
  readonly centre: Vec3;
  /** Metres. */
  readonly radius: number;
}

/** Where the ground has changed. */
export interface ChangedRegion extends VectorRegion {
  /** The widest feature in it, so that coarse tiles can ignore thin ones; missing for any width. */
  readonly width?: number;
  /** The ground may have moved by any amount. */
  readonly reshapes?: boolean;
}

/** Everything here may be read every frame; results are cached until an edit changes them. */
export interface VectorFeatures {
  /** Runs `run`, then rebuilds the curves it moved and reshaped all at once. Nothing is up to date until it returns. */
  batch(run: () => void): void;
  /** Increases with every change, including features that load as the camera moves. */
  readonly version: number;
  node(id: FeatureId): VectorNode | undefined;
  /** Whole features, never clipped, whose footprint touches the region. */
  curvesNear(region: VectorRegion): readonly ResolvedCurve[];
  areasNear(region: VectorRegion): readonly ResolvedArea[];
  /** Curves that meet at a node. */
  curvesAt(node: FeatureId): readonly ResolvedCurve[];

  // Editing. Each call updates profiles, terrain tiles and CPU heights around the change.
  addNode(position: Vec3): FeatureId;
  moveNode(id: FeatureId, position: Vec3): void;
  addCurve(curve: Omit<VectorCurve, "id">): FeatureId;
  updateCurve(id: FeatureId, change: Partial<Pick<VectorCurve, "controls" | "width" | "footprintWidth" | "profile">>): void;
  addArea(area: Omit<VectorArea, "id">): FeatureId;
  updateArea(id: FeatureId, change: Partial<Pick<VectorArea, "outline" | "bankWidth" | "height">>): void;
  /**
   * Removes curves and adds others as one change: solved once, reported once.
   * A curve to add gets a new id. Its `from` and `to` are nodes that exist after
   * the removal, or else any number: one node is made for each such number, at
   * the `start` or `end` given with it. Returns what was added, with its ids.
   */
  swapCurves(remove: readonly FeatureId[], add: readonly PlacedCurve[]): readonly VectorCurve[];
  /** Removes a curve or area, and any node that no curve uses afterwards. */
  remove(id: FeatureId): void;
  /** Called after each edit, or when procedural features load, with what changed. Returns an unsubscribe function. */
  onChange(listener: (regions: readonly VectorRegion[]) => void): void;
}
