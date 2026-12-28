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

export type LayoutId = "growth" | "farmland" | "cells";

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

/** Settings of the cells layout, an old town. Shares are from 0 to 1. */
export interface CellSettings {
  /** Usual width of a block, metres, and how irregular the blocks are. */
  readonly cellSize: number;
  readonly disorder: number;
  readonly square: boolean;
  /** Main streets that lead in; 0 takes them from the roads that are there, or else two to four. */
  readonly gates: number;
  /** Usual width of a house, metres. */
  readonly plotWidth: number;
  /** Share of the plots with a house, in the middle of the town and at its edge. */
  readonly filledMiddle: number;
  readonly filledEdge: number;
  /** Steepest ground to build on, rise over run. */
  readonly steepest: number;
  /** Share of the houses with a garden behind, and of the land between town and outline that is farmed. */
  readonly gardens: number;
  readonly fields: number;
  readonly borders: Borders;
}

export type Settings = GrowthSettings | FarmSettings | CellSettings;

/** Which settings a town has follows from its layout; these tell them apart. */
export const isFarmland = (settings: Settings): settings is FarmSettings => "fieldSize" in settings;
export const isCells = (settings: Settings): settings is CellSettings => "cellSize" in settings;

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

/** What covers a plot: the first two are yards, the last the paving of a square, the rest fields. */
export const PLOTS = ["lawn", "garden", "meadow", "wheat", "barley", "rapeseed", "ploughed", "cobbles"] as const;
export type PlotKind = (typeof PLOTS)[number];
export const isField = (kind: PlotKind): boolean => kind !== "lawn" && kind !== "garden" && kind !== "cobbles";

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
const OLD_TOWN: CellSettings = {
  cellSize: 70, disorder: 0.5, square: true, gates: 0, plotWidth: 7.7, filledMiddle: 0.95, filledEdge: 0.5,
  steepest: 0.15, gardens: 0.6, fields: 0.6, borders: "hedges",
};
export const CELL_PRESETS = {
  Timber: OLD_TOWN,
  Plaster: { ...OLD_TOWN, cellSize: 80, disorder: 0.4, plotWidth: 9 },
  Stone: { ...OLD_TOWN, cellSize: 65, disorder: 0.65, plotWidth: 7, filledEdge: 0.65 },
} satisfies Record<string, CellSettings>;
/** Looks that come with those presets. */
export const CELL_LOOKS: Readonly<Record<keyof typeof CELL_PRESETS, Looks>> = {
  Timber: {
    storeysFrom: 2, storeysTo: 4, storeyHeight: 2.7, pitch: 52, chimneys: true, wall: "timber",
    wallColour: [0.68, 0.63, 0.52], roofColour: [0.2, 0.065, 0.035], variety: 0.7,
    palette: [[0.62, 0.4, 0.16], [0.52, 0.2, 0.12], [0.3, 0.4, 0.3], [0.32, 0.42, 0.52], [0.72, 0.68, 0.58]],
  },
  Plaster: {
    storeysFrom: 3, storeysTo: 4, storeyHeight: 3.1, pitch: 46, chimneys: true, wall: "plaster",
    wallColour: [0.66, 0.5, 0.26], roofColour: [0.24, 0.075, 0.04], variety: 0.9,
    palette: [[0.62, 0.3, 0.2], [0.42, 0.52, 0.36], [0.36, 0.46, 0.55], [0.68, 0.6, 0.42], [0.6, 0.42, 0.38], [0.7, 0.67, 0.6]],
  },
  Stone: {
    storeysFrom: 2, storeysTo: 3, storeyHeight: 2.8, pitch: 48, chimneys: true, wall: "stone",
    wallColour: [0.42, 0.36, 0.26], roofColour: [0.075, 0.078, 0.085], variety: 0.4,
    palette: [[0.36, 0.32, 0.26], [0.48, 0.42, 0.31], [0.3, 0.29, 0.27]],
  },
};
export const RURAL: Looks = {
  storeysFrom: 1, storeysTo: 2, storeyHeight: 2.8, pitch: 38, chimneys: true,
  wall: "boards", wallColour: [0.55, 0.5, 0.42], roofColour: [0.16, 0.09, 0.07], variety: 0.5,
};
