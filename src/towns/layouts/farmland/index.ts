/** The farmland layout: its settings, presets and rows. make.ts lays it out. */
import { BORDERS, isField, RURAL, type Borders } from "../../types.ts";
import type { LayoutSpec } from "../layout.ts";

/** Shares are from 0 to 1. */
export type FarmSettings = {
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
};

export const farmlandSpec: LayoutSpec<FarmSettings> = {
  id: "farmland",
  name: "Farmland",
  noun: "area",
  looks: RURAL,
  // Farmland clears nothing, so all its trees stay.
  presets: {
    Mixed: {
      settings: {
        fieldSize: 90, farmed: 0.85, pasture: 0.4, steepest: 0.25, borders: "both", bordered: 0.6,
        farmsteads: true, farmDensity: 3, farmsByRoads: 0.5, tracks: true, tracked: 1, woods: true, wooded: 0.15, woodSize: 200,
      },
      trees: 1,
    },
    Pasture: {
      settings: {
        fieldSize: 120, farmed: 0.75, pasture: 0.95, steepest: 0.35, borders: "both", bordered: 0.8,
        farmsteads: true, farmDensity: 1.5, farmsByRoads: 0.3, tracks: true, tracked: 1, woods: true, wooded: 0.25, woodSize: 250,
      },
      trees: 1,
    },
    Crops: {
      settings: {
        fieldSize: 160, farmed: 0.95, pasture: 0.1, steepest: 0.2, borders: "hedges", bordered: 0.3,
        farmsteads: true, farmDensity: 1, farmsByRoads: 0.8, tracks: true, tracked: 1, woods: true, wooded: 0.05, woodSize: 150,
      },
      trees: 1,
    },
  },
  rows: [
    { key: "fieldSize", label: "Field size", type: "number", unit: "m", min: 30, max: 250, step: 5 },
    { key: "farmed", label: "Farmed", type: "share", ends: ["None", "All"] },
    { key: "pasture", label: "Pasture", type: "share", ends: ["Crops", "Pasture"] },
    { key: "steepest", label: "Steepest ground", type: "number", unit: "%", min: 5, max: 40, step: 1, scale: 100 },
    { key: "borders", label: "Borders", type: "choice", options: BORDERS },
    { key: "bordered", label: "Bordered sides", type: "share", ends: ["None", "All"] },
    { key: "farmsteads", label: "Farms", type: "switch" },
    { key: "farmDensity", label: "Farms per km²", type: "number", unit: "", min: 0.5, max: 10, step: 0.5, under: "farmsteads" },
    { key: "farmsByRoads", label: "Near roads", type: "share", ends: ["Anywhere", "By roads"], under: "farmsteads" },
    { key: "tracks", label: "Tracks", type: "switch" },
    { key: "tracked", label: "Farms with a track", type: "share", ends: ["None", "All"], under: "tracks" },
    { key: "woods", label: "Woods", type: "switch" },
    { key: "wooded", label: "Share", type: "share", ends: ["None", "Many"], max: 0.6, under: "woods" },
    { key: "woodSize", label: "Size", type: "number", unit: "m", min: 50, max: 600, step: 10, under: "woods" },
  ],
  keepsTrees: false,
  avoidsPlots: true,
  summary: ({ lots, plots }) => {
    const houses = lots.filter((l) => l.kind === "row" || l.kind === "house" || l.kind === "large").length;
    return `${plots.filter((p) => isField(p.kind)).length} fields. ${houses} farms.`;
  },
  tooFull: "This area has more tracks than the ground here can hold. Draw it smaller, or ask for fewer farms.",
};
