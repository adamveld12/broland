/**
 * The light of cities on the haze and clouds over them: a map of it around the
 * camera, made again when the camera has gone some way. src/sky lights the air
 * with it and src/clouds the clouds, both by `city_glow` of glow.wgsl.
 */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import type { Vec3, ViewState } from "../contracts.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import { cross, dot, normalize } from "../nav/math.ts";
import afarSource from "./afar.wgsl" with { type: "text" };
import type { FarCities } from "./afar.ts";
import mapSource from "./glow-map.wgsl" with { type: "text" };
import mipSource from "./glow-mip.wgsl" with { type: "text" };
import glowSource from "./glow.wgsl" with { type: "text" };

/** Texels a side: 5.6 MB in all. */
const SIDE = 1024;
const LEVELS = Math.log2(SIDE) + 1;
/** Metres from the middle to the sides, near the ground; twice that, and so on, from higher up, to this many doublings. */
const REACH = 160_000;
const DOUBLINGS = 5;
/** It goes at least this many times the camera's height. */
const HEIGHTS = 6;
/** Share of the reach that the camera moves before the map is made again. */
const MOVED = 0.2;
/** Above this height, m, nothing of it is to be seen. */
const CEILING = 6_000_000;

export class CityGlow {
  static readonly wgsl = glowSource;
  readonly map: GPUTextureView;
  readonly params: GPUBuffer;
  readonly sampler: GPUSampler;
  /** It may show this frame. */
  on = false;

  private readonly data = new Float32Array(16);
  private readonly texture: GPUTexture;
  private readonly spots: GPURenderPipeline;
  /** The coarser levels of `texture`, then those of the map from them. */
  private readonly steps: { readonly target: GPUTextureView; readonly pipeline: GPURenderPipeline; readonly group: GPUBindGroup }[];
  private readonly spotLayout: GPUBindGroupLayout;
  private group: GPUBindGroup | null = null;
  private doubling = -1;
  private middle: Vec3 = [0, 0, 1];
  /** The map holds any city. */
  private lit = false;

  constructor(private readonly device: GPUDevice, private readonly body: Body, private readonly cities: FarCities) {
    this.params = device.createBuffer({ label: "city glow", size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
    const texture = (label: string): GPUTexture => device.createTexture({
      label, size: [SIDE, SIDE], format: "r16float", mipLevelCount: LEVELS, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.texture = texture("city lamps");
    const spread = texture("city glow");
    this.map = spread.createView();
    this.spotLayout = device.createBindGroupLayout({
      label: "city glow",
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: {} },
        { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      ],
    });
    const city = afarSource.match(/^struct City \{[\s\S]*?^\}/m)![0];
    const module = device.createShaderModule({ label: "city glow", code: `${bodyWgsl(body)}${frameShader}\n${glowSource}\n${city}\n${mapSource}` });
    const add: GPUBlendComponent = { srcFactor: "one", dstFactor: "one" };
    this.spots = device.createRenderPipeline({
      label: "city glow",
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.spotLayout] }),
      vertex: { module, entryPoint: "spot_vs" },
      fragment: { module, entryPoint: "spot_fs", targets: [{ format: "r16float", blend: { color: add, alpha: add } }] },
      primitive: { topology: "triangle-strip" },
    });
    const mipModule = device.createShaderModule({ label: "city glow levels", code: mipSource });
    const mipLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} }],
    });
    const pipeline = (entryPoint: string): GPURenderPipeline => device.createRenderPipeline({
      label: "city glow levels",
      layout: device.createPipelineLayout({ bindGroupLayouts: [mipLayout] }),
      vertex: { module: mipModule, entryPoint: "mip_vs" },
      fragment: { module: mipModule, entryPoint, targets: [{ format: "r16float" }] },
    });
    const level = (from: GPUTexture, baseMipLevel: number): GPUTextureView => from.createView({ baseMipLevel, mipLevelCount: 1 });
    const groupOf = (resource: GPUTextureView): GPUBindGroup =>
      device.createBindGroup({ layout: mipLayout, entries: [{ binding: 0, resource }, { binding: 1, resource: this.sampler }] });
    const mip = pipeline("mip_fs"), tail = pipeline("tail_fs");
    this.steps = [
      ...Array.from({ length: LEVELS - 1 }, (_, i) => ({ target: level(this.texture, i + 1), pipeline: mip, group: groupOf(level(this.texture, i)) })),
      ...Array.from({ length: LEVELS }, (_, i) => ({ target: level(spread, i), pipeline: tail, group: groupOf(this.texture.createView({ baseMipLevel: i })) })),
    ];
  }

  update(view: ViewState, encoder: GPUCommandEncoder): void {
    const { surfacePos, sunOffset } = view;
    const R = this.body.radius, height = Math.hypot(...surfacePos) - R;
    const up = normalize(surfacePos), sun = normalize(sunOffset);
    const buffers = this.cities.buffers;
    // From high up the night may lie beyond the evening below.
    this.on = buffers !== null && height < CEILING && dot(up, sun) < 0.05 + Math.sin(Math.acos(Math.min(1, R / (R + Math.max(0, height)))));
    if (this.on) {
      const wanted = Math.log2((Math.max(1, height) * HEIGHTS) / REACH), { doubling } = this;
      // Down some way past where it went up, so that it does not go back and forth.
      if (doubling < 0 || (wanted > doubling && doubling < DOUBLINGS) || (doubling > 0 && wanted < doubling - 1.3)) {
        this.doubling = Math.min(DOUBLINGS, Math.max(0, Math.ceil(wanted)));
        this.group ??= this.device.createBindGroup({
          layout: this.spotLayout,
          entries: [{ binding: 0, resource: { buffer: buffers!.cities } }, { binding: 1, resource: { buffer: this.params } }, { binding: 2, resource: { buffer: buffers!.land } }],
        });
        this.make(up, encoder);
      } else if (Math.acos(Math.min(1, dot(up, this.middle))) * R > MOVED * REACH * 2 ** this.doubling) this.make(up, encoder);
    }
    this.on &&= this.lit;
    this.data[11] = this.on ? 1 : 0;
    this.data.set(sun, 12);
    this.device.queue.writeBuffer(this.params, 0, this.data);
  }

  /** The encoder's passes see the parameters that `update` writes after this. */
  private make(up: Vec3, encoder: GPUCommandEncoder): void {
    this.middle = up;
    const x = normalize(cross(Math.abs(up[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], up)), y = cross(up, x);
    const reach = REACH * 2 ** this.doubling, extent = reach / this.body.radius;
    this.data.set(x, 0);
    this.data[3] = extent;
    this.data.set(y, 4);
    this.data[7] = (2 * reach) / SIDE;
    this.data.set(up, 8);
    const clear = { loadOp: "clear", storeOp: "store" } as const;
    const pass = encoder.beginRenderPass({ label: "city glow", colorAttachments: [{ view: this.texture.createView({ mipLevelCount: 1 }), ...clear }] });
    pass.setPipeline(this.spots);
    pass.setBindGroup(0, this.group!);
    this.lit = this.cities.anyWithin(up, Math.atan(extent));
    if (this.lit) for (const [first, count] of this.cities.within(up, Math.atan(extent * Math.SQRT2))) pass.draw(4, count, 0, first);
    pass.end();
    for (const { target, pipeline, group } of this.steps) {
      const mip = encoder.beginRenderPass({ colorAttachments: [{ view: target, ...clear }] });
      mip.setPipeline(pipeline);
      mip.setBindGroup(0, group);
      mip.draw(3);
      mip.end();
    }
  }
}
