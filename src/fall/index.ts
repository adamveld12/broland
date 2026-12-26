/**
 * The rain and snow near the camera and the splashes they make, drawn over the
 * finished scene. Drops sit on a lattice fixed to the ground that wraps around
 * the camera, so there is nothing to keep for each of them.
 */
import { HDR_FORMAT, type Lighting, type ViewState } from "../contracts.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import { normalize } from "../nav/math.ts";
import type { Precipitation } from "../precipitation/index.ts";
import type { Wind } from "../wind/index.ts";
import source from "./fall.wgsl" with { type: "text" };

/** Metres a second that the four kinds of drop and of flake fall at. */
const SPEEDS = [4.5, 5.7, 7, 8.6, 0.7, 0.9, 1.1, 1.35];
/** Metres after which the lattices repeat: a multiple of the boxes in fall.wgsl. */
const PERIOD = 36;
const SPLASH_PERIOD = 18;
/** Seconds after which the clock of swirls and splashes starts again. */
const CLOCK = 600;
const DROPS = 24_000;
const SPLASHES = 1500;
/** mm/h at which the air is as full of drops as it gets, and from which they splash. */
const HEAVY = 30;
const SPLASHING = 2.5;
const SHUTTER = 1 / 60;
/** Seconds the drawn rate takes to follow. */
const EASE = 1.2;
/** Faster than this the camera has been placed, not flown, metres a second. */
const FASTEST = 3000;
/** Offsets, streaks, then three rows: see fall_Params. */
const FLOATS = 8 * 4 * 2 + 3 * 4;

export class Fall {
  /** How the rain far off slants and whether it is snow: see CloudRenderer.rain. */
  readonly curtain = new Float32Array(4);

  private readonly data = new Float32Array(FLOATS);
  private readonly uniforms: GPUBuffer;
  private readonly ripple = new Float32Array(2);
  private readonly drift = SPEEDS.map(() => [0, 0, 0]);
  private readonly last = [0, 0, 0];
  private readonly layout: GPUBindGroupLayout;
  private readonly drops: GPURenderPipeline;
  private readonly splashes: GPURenderPipeline;
  private group: GPUBindGroup | null = null;
  private depth: GPUTextureView | null = null;
  private clock = 0;
  private jumps = -1;
  private rate = 0;
  private dropCount = 0;
  private splashCount = 0;

  constructor(
    private readonly device: GPUDevice,
    frameLayout: GPUBindGroupLayout,
    private readonly lighting: Lighting,
    private readonly wind: Wind,
    private readonly precipitation: Precipitation,
  ) {
    this.uniforms = device.createBuffer({ label: "fall", size: FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    // The depth is read by fragments alone: vertices that read it would wait for the whole scene.
    this.layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
      ],
    });
    const module = device.createShaderModule({ label: "fall", code: `${frameShader}\n${lighting.wgsl}\n${source}` });
    const over: GPUBlendComponent = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
    const pipeline = (kind: string): GPURenderPipeline => device.createRenderPipeline({
      label: `fall ${kind}`,
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.layout, lighting.layout] }),
      vertex: { module, entryPoint: `fall_${kind}` },
      fragment: { module, entryPoint: `fall_${kind}Colour`, targets: [{ format: HDR_FORMAT, blend: { color: over, alpha: over } }] },
      primitive: { topology: "triangle-strip" },
    });
    this.drops = pipeline("drop");
    this.splashes = pipeline("splash");
  }

  /**
   * Call once a frame, after the precipitation's. `step` is the real seconds the
   * drops move by, 0 while time stands, and `elapsed` the real seconds passed.
   */
  update(view: ViewState, step: number, elapsed: number, jumps: number, water: number, height: number): void {
    const { surfacePos: p, altitudeSea, altitudeGround } = view;
    const here = this.precipitation.here;
    const seconds = Math.max(elapsed, 1e-3);
    this.rate += ((here?.rate ?? 0) - this.rate) * (1 - Math.exp(-seconds / EASE));
    this.clock = (this.clock + step) % CLOCK;

    const moved = p.map((v, i) => (v - this.last[i]) / seconds);
    const flying = jumps === this.jumps && Math.hypot(...moved) < FASTEST;
    this.jumps = jumps;
    for (let i = 0; i < 3; i++) this.last[i] = p[i];

    const under = altitudeSea === null || altitudeSea < water;
    const rate = under || this.rate < 0.05 ? 0 : this.rate;
    // Snow is many flakes for the same water.
    this.dropCount = Math.round(DROPS * Math.min(1, (rate * (1 + 3 * (here?.snow ?? 0))) / HEAVY) ** 0.6);
    // Splashes are too small to see from higher up.
    this.splashCount = rate > SPLASHING && (altitudeGround ?? altitudeSea!) < 15 ? Math.round(SPLASHES * Math.min(1, rate / HEAVY)) : 0;

    // Rain alone leaves rings on water.
    this.ripple[0] = rate * (1 - (here?.snow ?? 0));
    this.ripple[1] = this.clock;
    this.device.queue.writeBuffer(this.precipitation.buffer, 24, this.ripple);

    if (altitudeSea === null || altitudeSea > 50_000) return;
    const up = normalize(p);
    const smooth = this.wind.at(up, altitudeSea < 500 ? 500 : altitudeSea, { gusts: false, terrain: false });
    const snow = here?.snow ?? 0;
    // Metres upwind for each metre that what falls has still to fall.
    const slant = 1 / (7 - 5.8 * snow);
    const along = smooth[0] * up[0] + smooth[1] * up[1] + smooth[2] * up[2];
    for (let i = 0; i < 3; i++) this.curtain[i] = (smooth[i] - along * up[i]) * slant;
    this.curtain[3] = snow;

    if (this.dropCount === 0) return;
    const mean = this.wind.at(up, altitudeSea, { gusts: false });
    const gusty = this.wind.at(up, altitudeSea);
    const data = this.data;
    SPEEDS.forEach((speed, k) => {
      for (let i = 0; i < 3; i++) {
        const velocity = mean[i] + 0.4 * (gusty[i] - mean[i]) - up[i] * speed;
        const drift = this.drift[k];
        drift[i] = wrap(drift[i] + velocity * step, PERIOD);
        data[4 * k + i] = wrap(drift[i] - p[i], PERIOD);
        data[32 + 4 * k + i] = (velocity - (flying ? moved[i] : 0)) * SHUTTER;
      }
    });
    for (let i = 0; i < 3; i++) {
      data[64 + i] = wrap(-p[i], SPLASH_PERIOD);
      data[68 + i] = up[i];
    }
    data[67] = this.clock;
    data[71] = altitudeGround === null ? altitudeSea - water : Math.min(altitudeGround, altitudeSea - water);
    data[72] = (2 * Math.tan(view.fovY / 2)) / height;
    data[73] = snow;
    // Drizzle's drops are small ones.
    data[74] = 0.6 + 0.4 * Math.min(1, rate / 10);
    this.device.queue.writeBuffer(this.uniforms, 0, data);
  }

  /**
   * In the pass that has just lit the scene, hidden by what `depth` holds
   * nearer: a pass of its own would load and store the whole picture again.
   */
  draw(pass: GPURenderPassEncoder, depth: GPUTextureView, frameBindGroup: GPUBindGroup): void {
    if (this.dropCount === 0) return;
    if (depth !== this.depth) {
      this.depth = depth;
      this.group = this.device.createBindGroup({
        layout: this.layout,
        entries: [{ binding: 0, resource: { buffer: this.uniforms } }, { binding: 1, resource: depth }],
      });
    }
    pass.setBindGroup(0, frameBindGroup);
    pass.setBindGroup(1, this.group!);
    pass.setBindGroup(2, this.lighting.bindGroup);
    if (this.splashCount > 0) {
      pass.setPipeline(this.splashes);
      pass.draw(4, this.splashCount);
    }
    pass.setPipeline(this.drops);
    pass.draw(4, this.dropCount);
  }
}

function wrap(x: number, period: number): number {
  return x - period * Math.floor(x / period);
}
