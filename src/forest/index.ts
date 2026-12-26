import { GEOMETRIC_SHARE, MAX_TREE_DENSITY } from "./density.ts";
import forestSource from "./forest.wgsl" with { type: "text" };
import lightSource from "./light.wgsl" with { type: "text" };
import {
  CROWN_ALBEDO, CROWN_ASPECT, TABLE_AZIMUTHS, TABLE_BASE64, TABLE_DENSITIES, TABLE_LAYERS, TABLE_SIZE,
} from "./tables.ts";

export { MAX_TREE_DENSITY } from "./density.ts";

const CONSTANTS: Record<string, string> = {
  MAX_DENSITY: String(MAX_TREE_DENSITY),
  GEOMETRIC_SHARE: String(GEOMETRIC_SHARE),
  CROWN_ASPECT: CROWN_ASPECT.join(", "),
  CROWN_ALBEDO: CROWN_ALBEDO.join(", "),
  TABLE_SIZE: [TABLE_SIZE, TABLE_SIZE, TABLE_LAYERS].join(", "),
  ANGLES: String(TABLE_SIZE),
  AZIMUTHS: String(TABLE_AZIMUTHS),
  DENSITIES: String(TABLE_DENSITIES),
};

/**
 * forest_parts(), the far forest's light, with tree_phase() and canopy_glow()
 * that near trees share with it. Requires sky_Light, sky_NIGHT and sky_sampler
 * from the lighting code, and createForestTables() at group 2, binding 12.
 */
export const FOREST_LIGHT_WGSL: string = lightSource.replace(/\$\{(\w+)\}/g, (_, name: string) => CONSTANTS[name]);

/**
 * forest_shade() on top of FOREST_LIGHT_WGSL. Also requires `frame` and
 * sky_lightLifted() from the user.
 */
export const FOREST_WGSL: string = `${FOREST_LIGHT_WGSL}\n${forestSource}`;

/** The measured shares forest_parts reads. */
export function createForestTables(device: GPUDevice): GPUTextureView {
  const size = [TABLE_SIZE, TABLE_SIZE, TABLE_LAYERS];
  const texture = device.createTexture({
    label: "forest tables", size, dimension: "3d", format: "rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const data = Uint8Array.from(atob(TABLE_BASE64), (c) => c.charCodeAt(0));
  device.queue.writeTexture({ texture }, data, { bytesPerRow: 4 * TABLE_SIZE, rowsPerImage: TABLE_SIZE }, size);
  return texture.createView();
}
