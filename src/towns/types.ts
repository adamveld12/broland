/**
 * Towns: closed outlines that a layout fills with streets and buildings, see
 * docs/design/towns-growth.md. What the parts of src/towns share.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import type { PaintDelta } from "../paint/index.ts";
import type { RoadProfile } from "../roads/profile.ts";
import type { FeatureData } from "../vector/snapshot.ts";
import type { PlacedCurve } from "../vector/types.ts";

/** Metres east and north of a town's origin, on the plane that touches the planet there: see plane.ts. */
export type Point = readonly [x: number, y: number];
export type TownId = number;

export type LayoutId = string;

export type Borders = "none" | "fences" | "hedges" | "both";
/** As a layout's panel offers them. */
export const BORDERS: readonly { readonly id: Borders; readonly name: string }[] = [
  { id: "none", name: "None" },
  { id: "fences", name: "Fences" },
  { id: "hedges", name: "Hedges" },
  { id: "both", name: "Both" },
];

/** The settings of a town's layout, by name; each layout has a type of its own for them. */
export type Settings = Readonly<Record<string, number | boolean | string>>;

export type Wall = "boards" | "plaster" | "stone" | "timber";

/** How the buildings of a town look, whatever its layout. Lengths in metres, angles in degrees, colours linear. */
export interface Looks {
  readonly storeysFrom: number;
  readonly storeysTo: number;
  readonly storeyHeight: number;
  readonly pitch: number;
  readonly chimneys: boolean;
  readonly wall: Wall;
  readonly wallColour: readonly [number, number, number];
  readonly roofColour: readonly [number, number, number];
  /** Colours that walls take instead of the usual ones where they vary. */
  readonly palette?: readonly (readonly [number, number, number])[];
  /** How much buildings differ from each other, 0 to 1. */
  readonly variety: number;
}

/** What the user chooses. */
export interface TownDraft {
  /** A closed spline like a lake's: 3 points per piece, unit directions. */
  readonly outline: readonly Vec3[];
  readonly layout: LayoutId;
  readonly seed: number;
  /** Those of the layout. */
  readonly settings: Settings;
  readonly looks: Looks;
  /** Share of the trees that stay between the buildings. */
  readonly trees: number;
}

/** A town as made. Never changed in place: a change is another object with the same id. */
export interface Town extends TownDraft {
  readonly id: TownId;
  /** Unit direction, set once when the town is first drawn, so that the layout's grid stays where it is. */
  readonly origin: Vec3;
  readonly lots: readonly Lot[];
  readonly plots: readonly Plot[];
  readonly borders: readonly Border[];
  /** A closed line around the buildings, on the town's plane; empty without buildings. */
  readonly clearing: readonly Point[];
  /** The roads its streets cut, as they were before. */
  readonly cuts: readonly PlacedCurve[];
  /** Why nothing was made, for the user; null if all is well. */
  readonly problem: string | null;
}

/** All that is needed to draw a town's buildings and borders. */
export type Standing = Pick<Town, "origin" | "lots" | "borders" | "looks">;

/** The last three are an old town's: a house in a row, what stands behind one, and the inn or hall at the square. */
export const BUILDINGS = ["house", "large", "barn", "shed", "church", "row", "back", "inn"] as const;
export type BuildingKind = (typeof BUILDINGS)[number];

/** One building. */
export interface Lot {
  /** Middle of the footprint. */
  readonly x: number;
  readonly y: number;
  /** Radians from east, counterclockwise, of the way its front looks: towards the street. */
  readonly yaw: number;
  /** Along the front, and square to it. */
  readonly width: number;
  readonly depth: number;
  readonly storeys: number;
  readonly kind: BuildingKind;
  /** A whole number below 2^32, for everything about it that is random. */
  readonly seed: number;
}

/**
 * What covers a plot: a lawn or a garden behind a house, fields, the paving of a
 * square, and the trodden ground of a yard between houses. Saved by index: new
 * kinds go last.
 */
export const PLOTS = ["lawn", "garden", "meadow", "wheat", "barley", "rapeseed", "ploughed", "cobbles", "yard"] as const;
export type PlotKind = (typeof PLOTS)[number];
export const isField = (kind: PlotKind): boolean => kind !== "lawn" && kind !== "garden" && kind !== "cobbles" && kind !== "yard";

/** A rectangle of worked ground. Its rows run along the depth. */
export interface Plot extends Pick<Lot, "x" | "y" | "yaw" | "width" | "depth" | "seed"> {
  readonly kind: PlotKind;
}

/** A fence or hedge along a line; one that two plots share is there once. Gates are gaps between lines. */
export interface Border {
  readonly from: Point;
  readonly to: Point;
  readonly kind: "fence" | "hedge";
}

/** What the land offers a layout. */
export interface Site {
  /** The outline as a closed line, without the first point repeated. */
  readonly outline: readonly Point[];
  /** Metres above sea level, of the ground without the town's own streets. */
  height(x: number, y: number): number;
  /** Metres to the nearest lake, river or sea, negative in it. */
  water(x: number, y: number): number;
  /** Lines along the roads that are there already. */
  readonly roads: readonly Road[];
  /** Footprints of other towns' buildings, and for farmland their plots too. */
  readonly taken: readonly Pick<Lot, "x" | "y" | "yaw" | "width" | "depth">[];
}

export interface Road {
  readonly points: readonly Point[];
  /** Full width of the roadway. */
  readonly width: number;
}

export interface Street {
  /** Indexes into the plan's nodes. */
  readonly from: number;
  readonly to: number;
  /** As in VectorCurve: two handles per piece, with a joint between pieces. */
  readonly controls: readonly Point[];
  readonly profile: RoadProfile;
  /** As in VectorCurve. */
  readonly step?: number;
  readonly minor?: boolean;
}

/** What a layout makes. The same site, seed and settings always give the same plan. */
export interface Plan {
  /** Ends of streets. One that lies on a road that was there makes a junction with it. */
  readonly nodes: readonly Point[];
  readonly streets: readonly Street[];
  readonly lots: readonly Lot[];
  readonly plots: readonly Plot[];
  readonly borders: readonly Border[];
  readonly clearing: readonly Point[];
  readonly problem: string | null;
}

/** Messages to the worker that makes plans. `init` comes first; paint in the order it was made. */
export type ToTowns =
  | { readonly type: "init"; readonly body: Body }
  | { readonly type: "paint"; readonly delta: PaintDelta }
  | { readonly type: "make"; readonly request: PlanRequest };

export interface PlanRequest extends TownDraft {
  /** Handed back with the plan. */
  readonly serial: number;
  readonly origin: Vec3;
  /** Rivers, lakes and roads around the town, without its own streets. */
  readonly features: FeatureData;
  readonly roads: readonly Road[];
  readonly taken: Site["taken"];
}

export interface FromTowns {
  readonly serial: number;
  readonly plan: Plan;
}

export const RURAL: Looks = {
  storeysFrom: 1, storeysTo: 2, storeyHeight: 2.8, pitch: 38, chimneys: true,
  wall: "boards", wallColour: [0.55, 0.5, 0.42], roofColour: [0.16, 0.09, 0.07], variety: 0.5,
};
