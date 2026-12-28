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

export type LayoutId = "growth" | "farmland";

export type Middle = "none" | "green" | "church";

/** Settings of the growth layout. Shares are from 0 to 1. */
export interface GrowthSettings {
  readonly houses: number;
  readonly closeness: number;
  readonly farms: number;
  /** Steepest ground to build on, rise over run. */
  readonly steepest: number;
  /** Pull of water, and of high ground. */
  readonly water: number;
  readonly high: number;
  readonly middle: Middle;
  /** Share of the houses with a yard, and of the free land in the outline that is farmed. */
  readonly yards: number;
  readonly fields: number;
  readonly borders: Borders;
}

export type Borders = "none" | "fences" | "hedges" | "both";

/** Settings of the farmland layout. Shares are from 0 to 1. */
export interface FarmSettings {
  /** Usual side of a field, metres. */
  readonly fieldSize: number;
  /** Share of the land outside the woods that is farmed, and of the fields that are pasture. */
  readonly farmed: number;
  readonly pasture: number;
  /** Steepest ground that is farmed, rise over run. */
  readonly steepest: number;
  readonly borders: Borders;
  /** Share of the fields' sides that have a border. */
  readonly bordered: number;
  /** Lone farms: how many to a square kilometre, and how strongly roads draw them. */
  readonly farmsteads: boolean;
  readonly farmDensity: number;
  readonly farmsByRoads: number;
  /** Dirt tracks from the farms to the nearest road or track, for a share of the farms. */
  readonly tracks: boolean;
  readonly tracked: number;
  /** Patches of land left as it grows: their share of the outline, and usual width in metres. */
  readonly woods: boolean;
  readonly wooded: number;
  readonly woodSize: number;
}

export type Settings = GrowthSettings | FarmSettings;

/** Which settings a town has follows from its layout; this tells the two apart. */
export const isFarmland = (settings: Settings): settings is FarmSettings => "fieldSize" in settings;

export type Wall = "boards" | "plaster" | "stone";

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

export const BUILDINGS = ["house", "large", "barn", "shed", "church"] as const;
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

/** What covers a plot: the first two are yards, the rest fields. */
export const PLOTS = ["lawn", "garden", "meadow", "wheat", "barley", "rapeseed", "ploughed"] as const;
export type PlotKind = (typeof PLOTS)[number];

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

export type Layout<S extends Settings = GrowthSettings> = (site: Site, seed: number, settings: S, looks: Looks) => Plan;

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

export const GROWTH_PRESETS = {
  Village: { houses: 60, closeness: 0.5, farms: 0.2, steepest: 0.2, water: 0.2, high: 0, middle: "church", yards: 0.9, fields: 0.7, borders: "both" },
  Shore: { houses: 40, closeness: 0.7, farms: 0, steepest: 0.2, water: 1, high: 0, middle: "none", yards: 0.6, fields: 0.2, borders: "fences" },
  Hill: { houses: 25, closeness: 0.4, farms: 0.3, steepest: 0.35, water: 0, high: 0.8, middle: "church", yards: 0.6, fields: 0.5, borders: "hedges" },
} satisfies Record<string, GrowthSettings>;

/** Trees kept with each preset. */
export const GROWTH_TREES: Readonly<Record<keyof typeof GROWTH_PRESETS, number>> = { Village: 0.3, Shore: 0.2, Hill: 0.5 };

export const FARM_PRESETS = {
  Mixed: {
    fieldSize: 90, farmed: 0.85, pasture: 0.4, steepest: 0.25, borders: "both", bordered: 0.6,
    farmsteads: true, farmDensity: 3, farmsByRoads: 0.5, tracks: true, tracked: 1, woods: true, wooded: 0.15, woodSize: 200,
  },
  Pasture: {
    fieldSize: 120, farmed: 0.75, pasture: 0.95, steepest: 0.35, borders: "both", bordered: 0.8,
    farmsteads: true, farmDensity: 1.5, farmsByRoads: 0.3, tracks: true, tracked: 1, woods: true, wooded: 0.25, woodSize: 250,
  },
  Crops: {
    fieldSize: 160, farmed: 0.95, pasture: 0.1, steepest: 0.2, borders: "hedges", bordered: 0.3,
    farmsteads: true, farmDensity: 1, farmsByRoads: 0.8, tracks: true, tracked: 1, woods: true, wooded: 0.05, woodSize: 150,
  },
} satisfies Record<string, FarmSettings>;
export const RURAL: Looks = {
  storeysFrom: 1, storeysTo: 2, storeyHeight: 2.8, pitch: 38, chimneys: true,
  wall: "boards", wallColour: [0.55, 0.5, 0.42], roofColour: [0.16, 0.09, 0.07], variety: 0.5,
};
