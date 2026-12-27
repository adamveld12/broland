/**
 * Spray that a strong wind tears off breaking crests around the camera. Puffs sit
 * on a lattice fixed to the water that wraps around the camera; each shows only
 * while the sea's foam says that the water under it has just broken, so there is
 * nothing to keep for any of them.
 */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { HDR_FORMAT, type HeightField, type Lighting, type ViewState } from "../contracts.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import { normalize } from "../nav/math.ts";
import type { Ocean } from "../ocean/index.ts";
import { smoothstep } from "../planet/biomes.ts";
import type { Wind } from "../wind/index.ts";
import dropsSource from "./drops.wgsl" with { type: "text" };
import source from "./spray.wgsl" with { type: "text" };

const PUFFS = 16_000;
/** Metres after which the lattice repeats: a multiple of the boxes in spray.wgsl. */
const PERIOD = 480;
/** Seconds after which the clock starts again. */
const CLOCK = 600;
/** Winds over which crests begin to lose spray, m/s, for a sea that is fully grown. */
const TEARING = [13, 22] as const;
/** Metres above the sea over which it fades from sight, and metres of water in which it comes in. */
const HIGH = [60, 120] as const;
const SHALLOW = [8, 30] as const;
const FLOATS = 16;

export class Spray {
  private readonly data = new Float32Array(FLOATS);
  private readonly uniforms: GPUBuffer;
  private readonly layout: GPUBindGroupLayout;
  private readonly pipeline: GPURenderPipeline;
  private group: GPUBindGroup | null = null;
  private depth: GPUTextureView | null = null;
  private clock = 0;
  private strength = 0;

  constructor(
    private readonly device: GPUDevice,
    body: Body,
    frameLayout: GPUBindGroupLayout,
    private readonly lighting: Lighting,
    private readonly wind: Wind,
    private readonly ocean: Ocean,
    private readonly field: HeightField,
  ) {
    this.uniforms = device.createBuffer({ label: "spray", size: FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
      ],
    });
    const module = device.createShaderModule({
      label: "spray", code: `${bodyWgsl(body)}${frameShader}\n${lighting.wgsl}\n${ocean.wgsl}\n${dropsSource}\n${source}`,
    });
    const over: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
    this.pipeline = device.createRenderPipeline({
      label: "spray",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.layout, lighting.layout, ocean.layout] }),
      vertex: { module, entryPoint: "spray_puff" },
      fragment: { module, entryPoint: "spray_colour", targets: [{ format: HDR_FORMAT, blend: { color: over, alpha: over } }] },
      primitive: { topology: "triangle-strip" },
    });
  }

  get gpuBytes(): number {
    return this.uniforms.size;
  }

  /** Call once a frame, after the ocean's. `step` is the real seconds the waves move by. */
  update({ surfacePos: p, altitudeSea }: ViewState, step: number): void {
    this.clock = (this.clock + step) % CLOCK;
    this.strength = altitudeSea === null ? 0 : smoothstep(...TEARING, this.ocean.breaking) * (1 - smoothstep(...HIGH, altitudeSea));
    if (this.strength === 0) return;
    const up = normalize(p);
    const depth = -this.field.heightAt(up);
    this.strength *= smoothstep(...SHALLOW, depth);
    if (this.strength === 0) return;
    const data = this.data;
    for (let i = 0; i < 3; i++) data[i] = -p[i] - PERIOD * Math.floor(-p[i] / PERIOD);
    data[3] = this.clock;
    data.set(up, 4);
    data[7] = altitudeSea!;
    data.set(this.wind.at(up, 10, { gusts: false, terrain: false }), 8);
    data[11] = this.strength;
    data[12] = depth;
    this.device.queue.writeBuffer(this.uniforms, 0, data);
  }

  /** In the pass that has just lit the scene, as Fall.draw. */
  draw(pass: GPURenderPassEncoder, depth: GPUTextureView, frameBindGroup: GPUBindGroup): void {
    if (this.strength === 0) return;
    if (depth !== this.depth) {
      this.depth = depth;
      this.group = this.device.createBindGroup({
        layout: this.layout,
        entries: [{ binding: 0, resource: { buffer: this.uniforms } }, { binding: 1, resource: depth }],
      });
    }
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, frameBindGroup);
    pass.setBindGroup(1, this.group!);
    pass.setBindGroup(2, this.lighting.bindGroup);
    pass.setBindGroup(3, this.ocean.bindGroup);
    pass.draw(4, PUFFS);
  }
}
