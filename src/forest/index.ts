import { MAX_TREE_DENSITY } from "./density.ts";
import forestSource from "./forest.wgsl" with { type: "text" };

export { MAX_TREE_DENSITY, treeCover, type TreeCover } from "./density.ts";

/** Metres from the camera over which plain ground turns into shaded forest. */
export const FOREST_BLEND_START = 2_200;
export const FOREST_BLEND_END = 3_000;

/**
 * forest_shade() and the constants it needs. Requires `frame`, sky_lightAt() and
 * sky_NIGHT from the lighting code and `detail` (camera position) from the user.
 */
export const FOREST_WGSL: string = forestSource
  .replace("${MAX_DENSITY}", String(MAX_TREE_DENSITY))
  .replace("${BLEND_START}", `${FOREST_BLEND_START}.0`)
  .replace("${BLEND_END}", `${FOREST_BLEND_END}.0`);
