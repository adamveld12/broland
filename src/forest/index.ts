import { MAX_TREE_DENSITY } from "./density.ts";
import forestSource from "./forest.wgsl" with { type: "text" };
import lightSource from "./light.wgsl" with { type: "text" };

export { MAX_TREE_DENSITY, treeCover, type TreeCover } from "./density.ts";

/**
 * forest_parts(), the far forest's light, and the constants it needs. Requires
 * sky_Light and sky_NIGHT from the lighting code.
 */
export const FOREST_LIGHT_WGSL: string = lightSource.replace("${MAX_DENSITY}", String(MAX_TREE_DENSITY));

/**
 * forest_shade() on top of FOREST_LIGHT_WGSL. Also requires `frame`,
 * sky_lightAt() and `detail` (camera position) from the user.
 */
export const FOREST_WGSL: string = `${FOREST_LIGHT_WGSL}\n${forestSource}`;
