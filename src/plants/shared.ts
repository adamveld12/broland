/**
 * What the flora worker and the main thread agree on. The main thread must not
 * import the worker itself, which would build the flora again where it is drawn.
 */
import type { Vec3 } from "../contracts.ts";

/**
 * Bytes per vertex: position and sky seen f16x4, uv f16x2, normal and sway
 * snorm8x4, then the tint as sqrt(tint / 2) and tile + 128 for foliage, unorm8x4.
 */
export const VERTEX_STRIDE = 20;

/** Views per side of the grid they are baked on; at most 8, as a view's number is packed in 6 bits. */
export const GRID = 8;
export const VIEWS = GRID * GRID;
/** Texels per side of a view, powers of two. */
export const DEPTH_SIZE = 256;
export const TREE_COLOR_SIZE = 128;
export const SHRUB_COLOR_SIZE = 64;
/** Tree species whose views are resident at once. */
export const TREE_SLOTS = 20;
/** The views reach this far below the horizon, radians. */
const BELOW = (20 * Math.PI) / 180;

/** The above for the shaders. */
export const VIEW_WGSL = `const view_GRID = ${GRID}u;
const view_COUNT = ${VIEWS}u;
const view_SLOTS = ${TREE_SLOTS}u;
const view_DEPTH = ${DEPTH_SIZE}.0;
const view_COLOR = ${TREE_COLOR_SIZE}.0;
const view_SHRUB = ${SHRUB_COLOR_SIZE}.0;
const view_BELOW = ${BELOW};
`;

/** Right, up and towards-the-eye axes of the view at grid index `view`: a hemi-octahedral grid. */
export const VIEW_AXES: readonly { right: Vec3; up: Vec3; toEye: Vec3 }[] = Array.from({ length: VIEWS }, (_, view) => {
  const u = (2 * (view % GRID)) / (GRID - 1) - 1, v = (2 * Math.floor(view / GRID)) / (GRID - 1) - 1;
  const px = (u + v) / 2, pz = (u - v) / 2;
  const flat = Math.hypot(px, pz);
  const elevation = Math.atan2(Math.max(1 - Math.abs(px) - Math.abs(pz), 0), flat) * ((Math.PI / 2 + BELOW) / (Math.PI / 2)) - BELOW;
  const c = Math.cos(elevation) / (flat || 1);
  const toEye: Vec3 = [px * c, Math.sin(elevation), pz * c];
  const across = Math.hypot(toEye[0], toEye[2]);
  const right: Vec3 = across > 1e-4 ? [toEye[2] / across, 0, -toEye[0] / across] : [1, 0, 0];
  const up: Vec3 = [toEye[1] * right[2], toEye[2] * right[0] - toEye[0] * right[2], -toEye[1] * right[0]];
  return { right, up, toEye };
});
