/** What every layout hands back. */
import type { Plan } from "../types.ts";

/** The plan of a town where nothing could be made, with why. */
export const nothing = (problem: string): Plan => ({ nodes: [], streets: [], lots: [], plots: [], borders: [], clearing: [], problem });
