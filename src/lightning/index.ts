/**
 * Shows the flashes that `precipitation.flashes` lists: the light inside the
 * cloud and on the ground, and a bolt for those that strike. Which flashes there
 * are follows from weather time; how one flickers and how often one may be seen
 * follow real time, so that a fast clock is not a strobe.
 *
 * Never more than three peaks of light in any second, for people with
 * photosensitive epilepsy, and one flash at a time.
 */
import type { Body } from "../bodies/body.ts";
import { DEPTH_FORMAT, HDR_FORMAT, type Vec3, type ViewState } from "../contracts.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import { normalize } from "../nav/math.ts";
import type { Flash, Precipitation } from "../precipitation/index.ts";
import source from "./bolt.wgsl" with { type: "text" };

export interface Thunder extends Flash {
  /** Metres from the listener to the flash. */
  readonly distance: number;
  /** Real seconds from the flash until its thunder arrives. */
  readonly delay: number;
}

/** Metres a second. */
const SOUND = 343;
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

interface Lit {
  readonly flash: Flash;
  /** Real seconds, as `performance.now`. */
  readonly start: number;
  /** Seconds after `start`, and the share of the full light. */
  readonly peaks: readonly (readonly [number, number])[];
  readonly dim: number;
  /** Surface axes, metres from the planet's centre; null within the cloud. */
  readonly foot: Vec3 | null;
}

export class Lightning {
  /** Whether a flash lights the scene this frame, or did a moment ago. */
  lit = false;

  private readonly uniforms: GPUBuffer;
  private readonly segments: GPUBuffer;
  private readonly pipeline: GPURenderPipeline;
  private readonly data = new Float32Array(8);
  private readonly segmentData = new Float32Array(SEGMENTS * SEGMENT_FLOATS);
  private current: Lit | null = null;
  /** Real seconds of the peaks of the last second and of those to come. */
  private peaks: number[] = [];
  private last = NaN;
  private lastReal = 0;
  /** Whether the current flash's bolt is to be drawn this frame. */
  private bolt = false;

  constructor(
    private readonly device: GPUDevice,
    private readonly body: Body,
    frameLayout: GPUBindGroupLayout,
    private readonly precipitation: Pick<Precipitation, "flashes" | "here">,
    private readonly heightAt: (dir: Vec3) => number,
  ) {
    this.uniforms = device.createBuffer({ label: "bolt", size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.segments = device.createBuffer({ label: "bolt segments", size: this.segmentData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const module = device.createShaderModule({ label: "bolt", code: `${frameShader}\n${source}` });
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
  }

  /**
   * Call once a frame with the weather's seconds: starts the flashes that fell
   * due and writes into `light` the camera-relative place of the lit one and its
   * brightness, 0 for none.
   */
  update(view: ViewState, weatherTime: number, light: Float32Array): void {
    const now = performance.now() / 1000;
    const passed = weatherTime - this.last;
    const rate = passed / Math.max(now - this.lastReal, 1e-3);
    this.last = weatherTime;
    this.lastReal = now;
    // Of a jump of the clock only the last moments count.
    if (passed > 0) this.start(view, this.precipitation.flashes(weatherTime - Math.min(passed, 30), weatherTime), now, rate > FAST);

    const current = this.current;
    this.lit = false;
    this.bolt = false;
    light.fill(0);
    if (!current) return;
    const age = now - current.start;
    if (age > current.peaks[current.peaks.length - 1][0] + TAIL) {
      this.current = null;
      return;
    }
    let envelope = 0;
    for (const [at, share] of current.peaks) if (age >= at) envelope += share * Math.exp(-(age - at) / DECAY);
    const brightness = Math.min(1, envelope) * current.flash.strength * current.dim;
    this.lit = true;
    const { position } = current.flash;
    for (let i = 0; i < 3; i++) light[i] = position[i] - view.surfacePos[i];
    light[3] = brightness;
    if (current.foot) this.place(view, current.foot, brightness);
  }

  /** Adds the bolt to the finished scene, before bloom. */
  draw(encoder: GPUCommandEncoder, frameBindGroup: GPUBindGroup, color: GPUTextureView, depth: GPUTextureView, clouds: { readonly color: GPUTextureView; readonly distance: GPUTextureView }): void {
    if (!this.bolt) return;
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
    pass.draw(4, SEGMENTS);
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
    const near = due.filter(({ position }) => between(position, view.surfacePos) < reach);
    if (this.current || near.length === 0) return;
    this.peaks = this.peaks.filter((at) => at > now - 1);
    const flash = near.reduce((a, b) => (between(a.position, view.surfacePos) <= between(b.position, view.surfacePos) ? a : b));
    const random = generator(flash.seed);
    const count = fast ? 1 : 2 + Math.floor(random() * 2);
    if (this.peaks.length + count > PEAKS_A_SECOND) return;
    const span = 0.2 + 0.4 * random() - TAIL;
    const peaks = Array.from({ length: count }, (_, i) => {
      const at = i === 0 ? 0 : (span * (i + 0.6 * (random() - 0.5))) / (count - 1);
      return [at, i === 0 ? 1 : 0.4 + 0.6 * random()] as const;
    });
    for (const [at] of peaks) this.peaks.push(now + at);
    const foot = flash.ground ? this.strike(flash, random) : null;
    this.current = { flash, start: now, peaks, dim: fast ? FAST_DIM : 1, foot };
  }

  /** Makes the channel from the cloud base to the ground below the flash, and returns its foot. */
  private strike(flash: Flash, random: () => number): Vec3 {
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
    this.device.queue.writeBuffer(this.segments, 0, this.segmentData);
    return foot;
  }

  private place(view: ViewState, foot: Vec3, brightness: number): void {
    const offset = [foot[0] - view.surfacePos[0], foot[1] - view.surfacePos[1], foot[2] - view.surfacePos[2]];
    const distance = Math.hypot(offset[0], offset[1], offset[2]);
    // Haze all the way, and the rain about the camera over the first few kilometres.
    const through = Math.exp(-distance / 45_000 - (Math.min(distance, 5000) * (this.precipitation.here?.rate ?? 0)) / 50_000);
    this.data.set([offset[0], offset[1], offset[2], BOLT * brightness * through, view.fovY]);
    this.device.queue.writeBuffer(this.uniforms, 0, this.data);
    this.bolt = true;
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
