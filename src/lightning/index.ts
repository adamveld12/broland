/**
 * Shows the flashes that `precipitation.flashes` lists: the light inside the
 * cloud and on the ground, and a bolt for those that strike. Which flashes there
 * are follows from weather time; how one flickers and how often one may be seen
 * follow real time.
 *
 * Several flash at once. A fast clock, and a visitor who asks for reduced
 * motion, get one at a time and at most three peaks of light in any second.
 */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { DEPTH_FORMAT, HDR_FORMAT, type FrameTargets, type Lighting, type Vec3, type ViewState } from "../contracts.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import { normalize } from "../nav/math.ts";
import type { Flash, Precipitation } from "../precipitation/index.ts";
import source from "./bolt.wgsl" with { type: "text" };
import strikeSource from "./strike.wgsl" with { type: "text" };

export interface Thunder extends Flash {
  /** Metres from the listener to the flash. */
  readonly distance: number;
  /** Real seconds from the flash until its thunder arrives. */
  readonly delay: number;
}

/** How many flashes light the scene at once: four miss few even in a large storm. */
export const FLASHES = 4;
/** Metres within which a strike casts shadows. */
const CASTS = 12_000;
/** Metres a second. */
const SOUND = 343;
/** Peaks of light a second, where they are held down. */
const PEAKS_A_SECOND = 3;
/** Weather seconds a real second from which flashes are single and dim. */
const FAST = 30;
const FAST_DIM = 0.3;
/** Seconds in which a peak falls to 1/e, and in which the last one dies out. */
const DECAY = 0.05;
const TAIL = 0.15;
/** Metres to the farthest flash worth showing from below the clouds, and times the altitude from above them. */
const SEEN = 45_000;
const SEEN_ABOVE = 10;
/** Metres above the sea where a bolt leaves the cloud. */
const BASE = 1600;
/** Radiance of a bolt's core at full strength. */
const BOLT = 40;
/** Halvings of the main channel and of a branch. */
const MAIN = 5;
const BRANCH = 3;
const BRANCHES = 5;
const SEGMENTS = 2 ** MAIN + BRANCHES * 2 ** BRANCH;
const SEGMENT_FLOATS = 8;
const BOLT_FLOATS = 8;
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");

/** What trees and land leave of a strike's light. */
export interface StrikeShadows {
  readonly trees: { readonly strikeMap: GPUTextureView; readonly strikeParams: GPUBuffer };
  readonly land: { readonly strikeMap: GPUTextureView };
}

interface Lit {
  readonly flash: Flash;
  /** Real seconds, as `performance.now`. */
  readonly start: number;
  /** Seconds after `start`, and the share of the full light. */
  readonly peaks: readonly (readonly [number, number])[];
  readonly dim: number;
  /** The foot and the middle of the bolt, surface axes, metres from the planet's centre; null within the cloud. */
  readonly bolt: { readonly foot: Vec3; readonly middle: Vec3 } | null;
}

export class Lightning {
  /** Whether a flash lights the scene this frame, or did a moment ago. */
  lit = false;

  private readonly uniforms: GPUBuffer;
  private readonly segments: GPUBuffer;
  private readonly pipeline: GPURenderPipeline;
  private readonly shining: GPURenderPipeline;
  private readonly shineUniform: GPUBuffer;
  private readonly shineData = new Float32Array(8);
  private readonly data = new Float32Array(FLASHES * BOLT_FLOATS);
  private readonly segmentData = new Float32Array(SEGMENTS * SEGMENT_FLOATS);
  /** The flashes that light the scene; the place of each is that of its bolt in the buffers. */
  private readonly current: (Lit | null)[] = Array(FLASHES).fill(null);
  /** Real seconds of the peaks of the last second and of those to come. */
  private peaks: number[] = [];
  private last = NaN;
  private lastReal = 0;
  /** The strike that casts shadows, until it is over. */
  private casting: Lit | null = null;
  /** The flashes whose bolts are to be drawn this frame. */
  private bolts: number[] = [];

  constructor(
    private readonly device: GPUDevice,
    private readonly body: Body,
    frameLayout: GPUBindGroupLayout,
    private readonly lighting: Lighting,
    private readonly shadows: StrikeShadows,
    private readonly precipitation: Pick<Precipitation, "flashes" | "here">,
    private readonly heightAt: (dir: Vec3) => number,
  ) {
    this.uniforms = device.createBuffer({ label: "bolt", size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.segments = device.createBuffer({ label: "bolt segments", size: FLASHES * this.segmentData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const module = device.createShaderModule({ label: "bolt", code: `${frameShader}\nconst BOLTS = ${FLASHES};\nconst SEGMENTS = ${SEGMENTS}u;\n${source}` });
    const visibility = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const layout = device.createBindGroupLayout({
      label: "bolt",
      entries: [
        { binding: 0, visibility, buffer: {} },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "unfilterable-float" } },
      ],
    });
    const add: GPUBlendComponent = { srcFactor: "one", dstFactor: "one" };
    this.pipeline = device.createRenderPipeline({
      label: "bolt",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout] }),
      vertex: { module, entryPoint: "vertex" },
      fragment: { module, entryPoint: "fragment", targets: [{ format: HDR_FORMAT, blend: { color: add, alpha: add } }] },
      primitive: { topology: "triangle-strip" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "greater-equal" },
    });
    this.shineUniform = device.createBuffer({ label: "strike", size: this.shineData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const own = device.createBindGroupLayout({
      label: "strike",
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth", viewDimension: "2d-array" } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "2d-array" } },
      ],
    });
    const strike = device.createShaderModule({ label: "strike", code: `${bodyWgsl(body)}${frameShader}\n${lighting.wgsl}\n${strikeSource}` });
    this.shining = device.createRenderPipeline({
      label: "strike",
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, own, lighting.layout] }),
      vertex: { module: strike, entryPoint: "strike_fullscreen" },
      fragment: {
        module: strike, entryPoint: "strike_shine",
        // Adds what is there, times the pass's output, which may be negative.
        targets: [{ format: HDR_FORMAT, blend: { color: { srcFactor: "dst", dstFactor: "one" }, alpha: { srcFactor: "zero", dstFactor: "one" } } }],
      },
    });
  }

  /**
   * Call once a frame with the weather's seconds: starts the flashes that fell
   * due and writes the lit ones into `light`: all x, y and z from the camera,
   * then all brightnesses, 0 after the last.
   */
  update(view: ViewState, weatherTime: number, light: Float32Array): void {
    const now = performance.now() / 1000;
    const passed = weatherTime - this.last;
    const rate = passed / Math.max(now - this.lastReal, 1e-3);
    this.last = weatherTime;
    this.lastReal = now;
    // Of a jump of the clock only the last moments count.
    if (passed > 0) this.start(view, this.precipitation.flashes(weatherTime - Math.min(passed, 30), weatherTime), now, rate > FAST);

    this.bolts = [];
    light.fill(0);
    let count = 0;
    this.current.forEach((current, slot) => {
      if (!current) return;
      const age = now - current.start;
      if (age > current.peaks[current.peaks.length - 1][0] + TAIL) {
        this.current[slot] = null;
        if (current === this.casting) this.casting = null;
        return;
      }
      let envelope = 0;
      for (const [at, share] of current.peaks) if (age >= at) envelope += share * Math.exp(-(age - at) / DECAY);
      const brightness = Math.min(1, envelope) * current.flash.strength * current.dim;
      const { position } = current.flash;
      // By column, as the shaders compute all at once.
      for (let i = 0; i < 3; i++) light[i * FLASHES + count] = position[i] - view.surfacePos[i];
      light[3 * FLASHES + count] = brightness;
      count++;
      const { bolt } = current;
      if (!bolt) return;
      this.place(view, slot, bolt.foot, brightness);
      if (!this.casting && between(bolt.middle, view.surfacePos) < CASTS) this.casting = current;
      if (current !== this.casting) return;
      // The bolt, then the flash in the cloud: `Shine` of strike.wgsl.
      for (let i = 0; i < 3; i++) {
        this.shineData[i] = bolt.middle[i] - view.surfacePos[i];
        this.shineData[4 + i] = position[i] - view.surfacePos[i];
      }
      this.shineData[3] = this.shineData[7] = brightness;
      this.device.queue.writeBuffer(this.shineUniform, 0, this.shineData);
    });
    this.lit = count > 0;
    if (this.bolts.length > 0) this.device.queue.writeBuffer(this.uniforms, 0, this.data);
  }

  /** Where the strike that casts shadows shines from, metres from the planet's centre: one array as long as it lasts. */
  get strike(): Vec3 | null {
    return this.casting?.bolt?.middle ?? null;
  }

  /** Lights the drawn scene with the strike that casts shadows, before the clouds. */
  shine({ encoder, frameBindGroup, hdr, depth }: FrameTargets): void {
    if (!this.casting) return;
    const pass = encoder.beginRenderPass({ label: "strike", colorAttachments: [{ view: hdr, loadOp: "load", storeOp: "store" }] });
    pass.setPipeline(this.shining);
    pass.setBindGroup(0, frameBindGroup);
    pass.setBindGroup(1, this.device.createBindGroup({ layout: this.shining.getBindGroupLayout(1), entries: [
      { binding: 0, resource: depth },
      { binding: 1, resource: { buffer: this.shineUniform } },
      { binding: 2, resource: { buffer: this.shadows.trees.strikeParams } },
      { binding: 3, resource: this.shadows.trees.strikeMap },
      { binding: 4, resource: this.shadows.land.strikeMap },
    ] }));
    pass.setBindGroup(2, this.lighting.bindGroup);
    pass.draw(3);
    pass.end();
  }

  /** Adds the bolts to the finished scene, before bloom. */
  draw(encoder: GPUCommandEncoder, frameBindGroup: GPUBindGroup, color: GPUTextureView, depth: GPUTextureView, clouds: { readonly color: GPUTextureView; readonly distance: GPUTextureView }): void {
    if (this.bolts.length === 0) return;
    const group = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: { buffer: this.uniforms } },
        { binding: 1, resource: { buffer: this.segments } },
        { binding: 2, resource: clouds.color },
        { binding: 3, resource: clouds.distance },
      ],
    });
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: color, loadOp: "load", storeOp: "store" }],
      depthStencilAttachment: { view: depth, depthReadOnly: true },
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, frameBindGroup);
    pass.setBindGroup(1, group);
    for (const slot of this.bolts) pass.draw(4, SEGMENTS, 0, slot * SEGMENTS);
    pass.end();
  }

  /**
   * The flashes from `from` to `to` weather seconds around the camera, with when
   * their thunder reaches `at` (surface axes, metres).
   */
  heard(from: number, to: number, at: Vec3): Thunder[] {
    return this.precipitation.flashes(from, to).map((flash) => {
      const distance = between(flash.position, at);
      return { ...flash, distance, delay: distance / SOUND };
    });
  }

  private start(view: ViewState, due: readonly Flash[], now: number, fast: boolean): void {
    // Farther ones would only take the place of those that can be seen.
    const reach = Math.max(SEEN, SEEN_ABOVE * (view.altitudeSea ?? 0));
    const near = due.map((flash) => ({ flash, away: between(flash.position, view.surfacePos) }))
      .filter(({ away }) => away < reach).sort((a, b) => a.away - b.away);
    this.peaks = this.peaks.filter((at) => at > now - 1);
    const held = fast || REDUCED.matches;
    for (const { flash } of near) {
      const slot = this.current.indexOf(null);
      if (slot < 0 || (held && this.current.some(Boolean))) return;
      this.light(flash, slot, now, fast, held);
    }
  }

  private light(flash: Flash, slot: number, now: number, fast: boolean, held: boolean): void {
    const random = generator(flash.seed);
    const count = fast ? 1 : 2 + Math.floor(random() * 2);
    if (held && this.peaks.length + count > PEAKS_A_SECOND) return;
    const span = 0.2 + 0.4 * random() - TAIL;
    const peaks = Array.from({ length: count }, (_, i) => {
      const at = i === 0 ? 0 : (span * (i + 0.6 * (random() - 0.5))) / (count - 1);
      return [at, i === 0 ? 1 : 0.4 + 0.6 * random()] as const;
    });
    for (const [at] of peaks) this.peaks.push(now + at);
    const bolt = flash.ground ? this.fork(flash, slot, random) : null;
    this.current[slot] = { flash, start: now, peaks, dim: fast ? FAST_DIM : 1, bolt };
  }

  /** Makes the channel from the cloud base to the ground below the flash. */
  private fork(flash: Flash, slot: number, random: () => number): Lit["bolt"] {
    const up = normalize(flash.position);
    const east = normalize([-up[1], up[0], 0]);
    const north: Vec3 = [-up[2] * east[1], up[2] * east[0], up[0] * east[1] - up[1] * east[0]];
    const ground = Math.max(0, this.heightAt(up));
    const radius = this.body.radius + ground;
    const foot: Vec3 = [up[0] * radius, up[1] * radius, up[2] * radius];
    // East, north and up from the foot.
    const jagged = (from: number[], to: number[], halvings: number): number[][] => {
      let points = [from, to];
      for (let h = 0; h < halvings; h++) {
        points = points.flatMap((a, i) => {
          const b = points[i + 1];
          if (!b) return [a];
          const reach = 0.22 * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
          return [a, [0, 1, 2].map((k) => (a[k] + b[k]) / 2 + (random() - 0.5) * 2 * reach * (k === 2 ? 0.4 : 1))];
        });
      }
      return points;
    };
    let at = 0;
    const add = (points: number[][], share: number, radius: number): void => {
      for (let i = 0; i + 1 < points.length; i++) {
        for (const [p, w] of [[points[i], share], [points[i + 1], radius]] as const) {
          for (let k = 0; k < 3; k++) this.segmentData[at++] = p[0] * east[k] + p[1] * north[k] + p[2] * up[k];
          this.segmentData[at++] = w;
        }
      }
    };
    const height = Math.max(200, BASE - ground);
    const main = jagged([(random() - 0.5) * 700, (random() - 0.5) * 700, height], [0, 0, 0], MAIN);
    add(main, 1, 6);
    for (let branch = 0; branch < BRANCHES; branch++) {
      const from = main[1 + Math.floor(random() * (main.length * 0.7))];
      const turn = random() * 2 * Math.PI;
      const length = from[2] * (0.25 + 0.35 * random());
      const to = [from[0] + 0.7 * length * Math.cos(turn), from[1] + 0.7 * length * Math.sin(turn), from[2] - 0.7 * length];
      add(jagged(from, to, BRANCH), 0.25, 2);
    }
    this.device.queue.writeBuffer(this.segments, slot * this.segmentData.byteLength, this.segmentData);
    return { foot, middle: [foot[0] + (up[0] * height) / 2, foot[1] + (up[1] * height) / 2, foot[2] + (up[2] * height) / 2] };
  }

  private place(view: ViewState, slot: number, foot: Vec3, brightness: number): void {
    const offset = [foot[0] - view.surfacePos[0], foot[1] - view.surfacePos[1], foot[2] - view.surfacePos[2]];
    const distance = Math.hypot(offset[0], offset[1], offset[2]);
    // Haze all the way, and the rain about the camera over the first few kilometres.
    const through = Math.exp(-distance / 45_000 - (Math.min(distance, 5000) * (this.precipitation.here?.rate ?? 0)) / 50_000);
    this.data.set([offset[0], offset[1], offset[2], BOLT * brightness * through, view.fovY], slot * BOLT_FLOATS);
    this.bolts.push(slot);
  }
}

function between(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Numbers from 0 to 1 that follow from a 32-bit seed (mulberry32). */
function generator(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
