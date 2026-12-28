/** The growth layout, a village: its settings, presets and rows. make.ts lays one out. */
import { BORDERS, isField, RURAL, type Borders } from "../../types.ts";
import type { LayoutSpec } from "../layout.ts";

type Middle = "none" | "green" | "church";

/** Shares are from 0 to 1. */
export type GrowthSettings = {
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
};

const MIDDLES: readonly { id: Middle; name: string }[] = [
  { id: "none", name: "None" },
  { id: "green", name: "Green" },
  { id: "church", name: "Church" },
];

export const growthSpec: LayoutSpec<GrowthSettings> = {
  id: "growth",
  name: "Village",
  noun: "town",
  looks: RURAL,
  presets: {
    Village: {
      settings: { houses: 60, closeness: 0.5, farms: 0.2, steepest: 0.2, water: 0.2, high: 0, middle: "church", yards: 0.9, fields: 0.7, borders: "both" },
      trees: 0.3,
    },
    Shore: {
      settings: { houses: 40, closeness: 0.7, farms: 0, steepest: 0.2, water: 1, high: 0, middle: "none", yards: 0.6, fields: 0.2, borders: "fences" },
      trees: 0.2,
    },
    Hill: {
      settings: { houses: 25, closeness: 0.4, farms: 0.3, steepest: 0.35, water: 0, high: 0.8, middle: "church", yards: 0.6, fields: 0.5, borders: "hedges" },
      trees: 0.5,
    },
  },
  rows: [
    { key: "houses", label: "Houses", type: "number", unit: "", min: 3, max: 400, step: 1 },
    { key: "closeness", label: "Closeness", type: "share", ends: ["Loose", "Close"] },
    { key: "farms", label: "Farms", type: "share", ends: ["None", "Many"] },
    { key: "water", label: "Pull of water", type: "share", ends: ["None", "Strong"] },
    { key: "high", label: "Pull of high ground", type: "share", ends: ["None", "Strong"] },
    { key: "steepest", label: "Steepest ground", type: "number", unit: "%", min: 5, max: 40, step: 1, scale: 100 },
    { key: "middle", label: "Middle", type: "choice", options: MIDDLES },
    { key: "yards", label: "Yards", type: "share", ends: ["None", "All"] },
    { key: "fields", label: "Fields", type: "share", ends: ["None", "Many"] },
    { key: "borders", label: "Borders", type: "choice", options: BORDERS },
  ],
  // Files from before towns had yards, fields and borders.
  missing: { yards: 0, fields: 0, borders: "none" },
  keepsTrees: true,
  avoidsPlots: false,
  summary: ({ lots, plots }) => {
    const fields = plots.filter((p) => isField(p.kind)).length;
    return `${lots.length} buildings.${fields > 0 ? ` ${fields} fields.` : ""}`;
  },
  tooFull: "This town has more streets than the ground here can hold. Draw it smaller, or ask for fewer houses.",
};
