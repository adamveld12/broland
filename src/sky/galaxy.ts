/** The Milky Way behind the stars, as a cube map that is made a face a frame. */
import { HDR_FORMAT, type Vec3 } from "../contracts.ts";
import source from "./galaxy.wgsl" with { type: "text" };

/**
 * Towards the galaxy's north and its middle in the axes of the stars, as from the
 * Earth's ecliptic: longitude 180.0, latitude 29.8 and 266.8, -5.5.
 */
export const GALAXY_NORTH: Vec3 = [-0.8678, -0.0003, 0.497];
export const GALAXY_CENTRE: Vec3 = [-0.055, -0.9939, -0.0966];
const wgsl = (v: Vec3): string => `vec3f(${v.map((x) => x.toFixed(4)).join(", ")})`;
export const galaxyWgsl = `const sky_GALAXY_NORTH = ${wgsl(GALAXY_NORTH)};\nconst sky_GALAXY_CENTRE = ${wgsl(GALAXY_CENTRE)};\n`;

/** Texels a side of a face: 6.8 MB in all. */
const SIDE = 384;

export class Galaxy {
  readonly map: GPUTextureView;
  private readonly texture: GPUTexture;
  private readonly pipeline: GPURenderPipeline;
  private made = 0;

  constructor(device: GPUDevice) {
    const module = device.createShaderModule({ label: "galaxy", code: galaxyWgsl + source.replace("${SIDE}", SIDE.toString()) });
    this.pipeline = device.createRenderPipeline({
      label: "galaxy", layout: "auto", vertex: { module, entryPoint: "galaxy_vs" }, fragment: { module, entryPoint: "galaxy_fs", targets: [{ format: HDR_FORMAT }] },
    });
    this.texture = device.createTexture({ label: "galaxy", size: [SIDE, SIDE, 6], format: HDR_FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    this.map = this.texture.createView({ dimension: "cube" });
  }

  /** Makes what is still missing of it. */
  prepare(encoder: GPUCommandEncoder): void {
    if (this.made === 6) return;
    const face = this.made++;
    const pass = encoder.beginRenderPass({
      label: "galaxy",
      colorAttachments: [{ view: this.texture.createView({ dimension: "2d", baseArrayLayer: face, arrayLayerCount: 1 }), loadOp: "clear", storeOp: "store" }],
    });
    pass.setPipeline(this.pipeline);
    pass.draw(3, 1, 0, face);
    pass.end();
  }
}
