/** The cells layout, an old town: its settings, presets and rows. make.ts lays one out. */
import { BORDERS, isField, type Borders, type Looks } from "../../types.ts";
import type { LayoutSpec } from "../layout.ts";

/** Shares are from 0 to 1. */
export type CellSettings = {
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
};

const OLD_TOWN: CellSettings = {
  cellSize: 70, disorder: 0.5, square: true, gates: 0, plotWidth: 7.7, filledMiddle: 0.95, filledEdge: 0.5,
  steepest: 0.15, gardens: 0.6, fields: 0.6, borders: "hedges",
};

const TIMBER: Looks = {
  storeysFrom: 2, storeysTo: 4, storeyHeight: 2.7, pitch: 52, chimneys: true, wall: "timber",
  wallColour: [0.68, 0.63, 0.52], roofColour: [0.2, 0.065, 0.035], variety: 0.7,
  palette: [[0.62, 0.4, 0.16], [0.52, 0.2, 0.12], [0.3, 0.4, 0.3], [0.32, 0.42, 0.52], [0.72, 0.68, 0.58]],
};

export const cellsSpec: LayoutSpec<CellSettings> = {
  id: "cells",
  name: "Old town",
  noun: "town",
  looks: TIMBER,
  presets: {
    Timber: { settings: OLD_TOWN, looks: TIMBER, trees: 0.1 },
    Plaster: {
      settings: { ...OLD_TOWN, cellSize: 80, disorder: 0.4, plotWidth: 9 },
      looks: {
        storeysFrom: 3, storeysTo: 4, storeyHeight: 3.1, pitch: 46, chimneys: true, wall: "plaster",
        wallColour: [0.66, 0.5, 0.26], roofColour: [0.24, 0.075, 0.04], variety: 0.9,
        palette: [[0.62, 0.3, 0.2], [0.42, 0.52, 0.36], [0.36, 0.46, 0.55], [0.68, 0.6, 0.42], [0.6, 0.42, 0.38], [0.7, 0.67, 0.6]],
      },
      trees: 0.1,
    },
    Stone: {
      settings: { ...OLD_TOWN, cellSize: 65, disorder: 0.65, plotWidth: 7, filledEdge: 0.65 },
      looks: {
        storeysFrom: 2, storeysTo: 3, storeyHeight: 2.8, pitch: 48, chimneys: true, wall: "stone",
        wallColour: [0.42, 0.36, 0.26], roofColour: [0.075, 0.078, 0.085], variety: 0.4,
        palette: [[0.36, 0.32, 0.26], [0.48, 0.42, 0.31], [0.3, 0.29, 0.27]],
      },
      trees: 0.1,
    },
  },
  rows: [
    { key: "cellSize", label: "Block size", type: "number", unit: "m", min: 50, max: 120, step: 5 },
    { key: "disorder", label: "Disorder", type: "share", ends: ["Even", "Wild"] },
    { key: "square", label: "Square", type: "switch" },
    {
      key: "gates", label: "Gates", type: "number", unit: "", min: 0, max: 6, step: 1,
      note: "At 0 gates, the main streets follow the roads that are there.",
    },
    { key: "plotWidth", label: "House width", type: "number", unit: "m", min: 4, max: 14, step: 0.1 },
    { key: "filledMiddle", label: "Filled in the middle", type: "share", ends: ["None", "All"] },
    { key: "filledEdge", label: "Filled at the edge", type: "share", ends: ["None", "All"] },
    { key: "gardens", label: "Gardens", type: "share", ends: ["None", "All"] },
    { key: "fields", label: "Fields", type: "share", ends: ["None", "Many"] },
    { key: "borders", label: "Borders", type: "choice", options: BORDERS },
    { key: "steepest", label: "Steepest ground", type: "number", unit: "%", min: 5, max: 30, step: 1, scale: 100 },
  ],
  keepsTrees: true,
  avoidsPlots: true,
  plansWalls: true,
  summary: ({ lots, plots }) => {
    const houses = lots.filter((l) => l.kind === "row" || l.kind === "house" || l.kind === "large").length;
    const fields = plots.filter((p) => isField(p.kind)).length;
    return `${houses} houses.${fields > 0 ? ` ${fields} fields.` : ""}`;
  },
  tooFull: "This town has more streets than the ground here can hold. Draw it smaller, or ask for larger blocks.",
};
