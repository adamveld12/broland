/** How the lines of fences and hedges are cut and where they are left out: the same for what is drawn and what is hit. */

/** Lengths of pieces at each level of detail, metres, stretched so that a whole number fits; 0 where there are none. */
export const PIECE = { fence: [2.5, 5, 0], hedge: [2, 8, 20] };
/** Lines shorter than this are round yards: low hedges, and some painted pickets. */
export const YARD = 30;
/** Nothing stands nearer to a road than this, metres. */
export const CLEAR = 0.3;
/** Shorter lines are left out, metres. */
export const SHORTEST = 0.5;
/** Height and thickness, metres, without a hedge's lumps, as in borders.wgsl. */
export const SIZES = {
  fence: { height: 1.1, thickness: 0.1 },
  hedge: { height: 1.3, thickness: 1.1 },
  lowHedge: { height: 0.9, thickness: 0.9 },
} as const;

/** How many of the shortest pieces a line has. */
export const piecesIn = (kind: "fence" | "hedge", length: number): number => Math.max(1, Math.round(length / PIECE[kind][0]));
