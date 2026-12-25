/**
 * The GPU side of the wave sprites: the particles as last uploaded, and the pass
 * that makes this frame's sprites and the screen-space indirection grid of them
 * (Yu et al. 2009, section 5.2).
 */
import { PLANET } from "../contracts.ts";
import { Mirror } from "../upload.ts";
import binSource from "./bin.wgsl" with { type: "text" };
import { FADE, MAX_SPRITES, PER_CELL, SOURCE } from "./particles.ts";
import common from "./sprites.wgsl" with { type: "text" };

/** Words per sprite; matches `Sprite` in sprites.wgsl. */
const SPRITE = 8;
/** Indirection cells: enough for 4096 x 2304 at the smallest sprite. */
const MAX_CELLS = 1 << 16;

export class SpriteGrid {
  readonly sources: Mirror;
  readonly sprites: GPUBuffer;
  readonly cells: GPUBuffer;
  private readonly order: Mirror;
  private readonly pipeline: GPUComputePipeline;
  private readonly bindGroup: GPUBindGroup;

  constructor(device: GPUDevice, params: GPUBuffer) {
    const buffer = (label: string, size: number): GPUBuffer =>
      device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.sources = new Mirror(device, buffer("river particles", MAX_SPRITES * SOURCE * 4));
    this.order = new Mirror(device, buffer("river sprite order", MAX_SPRITES * 2));
    this.sprites = buffer("river sprites", MAX_SPRITES * SPRITE * 4);
    this.cells = buffer("river cells", MAX_CELLS * PER_CELL * 4);
    const code = `${common}\n${binSource.replace("${RADIUS}", `${PLANET.radius}.0`).replace("${FADE}", String(FADE))}`;
    const module = device.createShaderModule({ label: "river sprites", code });
    this.pipeline = device.createComputePipeline({ label: "river sprites", layout: "auto", compute: { module, entryPoint: "main" } });
    this.bindGroup = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [params, this.sources.buffer, this.order.buffer, this.sprites, this.cells]
        .map((b, binding) => ({ binding, resource: { buffer: b } })),
    });
  }

  get gpuBytes(): number {
    return this.sources.buffer.size + this.order.buffer.size + this.sprites.size + this.cells.size;
  }

  /** `order` holds `count` particle numbers; `cells` is how many of the grid's are on screen. */
  update(encoder: GPUCommandEncoder, order: Uint16Array<ArrayBuffer>, count: number, cells: number): void {
    if (count === 0) return;
    this.order.write(new Uint32Array(order.buffer), Math.ceil(count / 2));
    encoder.clearBuffer(this.cells, 0, Math.min(cells, MAX_CELLS) * PER_CELL * 4);
    const pass = encoder.beginComputePass({ label: "river sprites" });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.dispatchWorkgroups(Math.ceil(count / 64));
    pass.end();
  }
}
