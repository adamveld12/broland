/**
 * Shadows the land casts on itself and the sky it hides, from square height
 * windows around the camera, each level four times as coarse as the one inside
 * it. A window is rebuilt in a spare slot, band by band, when the camera leaves
 * its middle or its ground changes; the sun is marched again when it has moved.
 */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { TILE_QUADS, type ReliefMap, type Vec3, type ViewState } from "../contracts.ts";
import { BIOME, CALM, CHANNELS, HEIGHT } from "../paint/channels.ts";
import type { PaintStore } from "../paint/store.ts";
import { smoothstep } from "../planet/biomes.ts";
import type { PlanetProducer } from "../planet/producer.ts";
import type { ChangedRegion } from "../vector/types.ts";
import lookupShader from "./lookup.wgsl" with { type: "text" };
import marchShader from "./march.wgsl" with { type: "text" };

const SIDE = 384;
/** 32-bit words of paint a texel, as heights.wgsl reads them. */
const PAINT_WORDS = 5;
/** Metres a texel in the last window, which reaches 295 km to each side: less on a small body, or it would reach past the edge of it. */
const COARSEST = 1536;
const LEVELS = 4;
/** One more than the windows, for the one being rebuilt. */
const SLOTS = LEVELS + 1;
/** The finest windows, whose land also casts shadows in the light of a lightning strike. */
const STRIKES = 2;
const TEXELS = SIDE * SIDE;
/** Rows a frame: of heights or openness, and of the cheaper sun march. */
const BAND = 48;
const SUN_BAND = 96;
/** Chord between sun directions that calls for a new march: 0.1 degree. */
const SUN_STEP = 0.0017;
/** Words of `relief_Window`, `relief_Params` and `March`. */
const WINDOW = 12;
const PARAMS = LEVELS * WINDOW + 4;
const MARCH = (LEVELS + 1) * WINDOW + 8;

/**
 * The producer whose heights the windows hold: `reliefCode` has the compute
 * shader `relief_heights`, which reads what `frameData` returns at binding 0.
 */
export type HeightSource = Pick<PlanetProducer, "frameData" | "frameBytes" | "reliefCode">;

type Direction = [number, number, number];

interface Window {
  centre: Direction;
  axisU: Direction;
  axisV: Direction;
  slot: number;
  /** 0 while empty. */
  spacing: number;
  /** The ground under it changed since it was filled. */
  dirty: boolean;
}

const enum Stage { Heights, Openness, Sun }

interface Job {
  level: number;
  target: Window;
  stage: Stage;
  row: number;
  /** A new window, to be swapped in; otherwise the live one is marched again. */
  build: boolean;
  /** All rows at once, where there is nothing to show meanwhile. */
  whole: boolean;
  painted: boolean;
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function unit(x: number, y: number, z: number): Direction {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

const cross = (a: Vec3, b: Vec3): Direction => unit(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);

/** How far `at` lies from the middle of the window, in metres along its wider axis. */
function offCentre(radius: number, w: Window, at: Vec3): number {
  const z = dot(at, w.centre);
  if (w.spacing === 0 || z < 0.5) return Infinity;
  return (Math.max(Math.abs(dot(at, w.axisU)), Math.abs(dot(at, w.axisV))) / z) * radius;
}

/** A window with texels of `spacing` metres around `at`: whole texels from the old one, if it is near. */
function around(radius: number, old: Window, at: Vec3, spacing: number, slot: number): Window {
  let centre: Direction, axisU: Direction;
  if (offCentre(radius, old, at) < SIDE * spacing) {
    const k = radius / dot(at, old.centre) / spacing;
    const x = (Math.round(dot(at, old.axisU) * k) * spacing) / radius;
    const y = (Math.round(dot(at, old.axisV) * k) * spacing) / radius;
    const { centre: c, axisU: u, axisV: v } = old;
    centre = unit(c[0] + x * u[0] + y * v[0], c[1] + x * u[1] + y * v[1], c[2] + x * u[2] + y * v[2]);
    const lean = dot(u, centre);
    axisU = unit(u[0] - lean * centre[0], u[1] - lean * centre[1], u[2] - lean * centre[2]);
  } else {
    centre = [at[0], at[1], at[2]];
    axisU = cross(Math.abs(at[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], centre);
  }
  return { centre, axisU, axisV: cross(centre, axisU), slot, spacing, dirty: false };
}

function packWindow(floats: Float32Array, words: Uint32Array, at: number, w: Window): void {
  floats.set(w.centre, at);
  words[at + 3] = w.slot;
  floats.set(w.axisU, at + 4);
  floats[at + 7] = w.spacing;
  floats.set(w.axisV, at + 8);
}

export class Relief implements ReliefMap {
  readonly wgsl = lookupShader.replaceAll("${SIDE}", String(SIDE));
  readonly map: GPUTextureView;
  /** The share of a lightning strike's light that passes the terrain, a layer for each of the finest windows. */
  readonly strikeMap: GPUTextureView;
  readonly params: GPUBuffer;
  readonly gpuBytes: number;

  private readonly heights: GPUComputePipeline;
  private readonly openness: GPUComputePipeline;
  private readonly sunMarch: GPUComputePipeline;
  private readonly heightGroup: GPUBindGroup;
  private readonly openGroup: GPUBindGroup;
  private readonly sunGroup: GPUBindGroup;
  private readonly strikeMarch: GPUComputePipeline;
  private readonly strikes: { readonly march: GPUBuffer; readonly group: GPUBindGroup }[];
  /** What the strike's shadows were last made from: its place, and the windows. */
  private struck: readonly unknown[] = [];
  private readonly tile: GPUBuffer;
  private readonly fill: GPUBuffer;
  private readonly fillData = new Uint32Array(4);
  private readonly painted: GPUBuffer;
  private readonly paintData = new Float32Array(PAINT_WORDS * TEXELS);
  private readonly paintBytes = new Uint8Array(this.paintData.buffer);
  private readonly sample = new Float32Array(CHANNELS);
  private readonly march: GPUBuffer;
  private readonly marchFloats = new Float32Array(MARCH);
  private readonly marchWords = new Uint32Array(this.marchFloats.buffer);
  private readonly paramFloats = new Float32Array(PARAMS);
  private readonly paramWords = new Uint32Array(this.paramFloats.buffer);
  /** Metres a texel, finest first. */
  private readonly spacings: readonly number[];
  private readonly windows: Window[] = Array.from({ length: LEVELS }, (_, slot) => (
    { centre: [0, 0, 0], axisU: [0, 0, 0], axisV: [0, 0, 0], slot, spacing: 0, dirty: false }
  ));
  private spare = LEVELS;
  private job: Job | null = null;
  /** The sun the current round of marches uses, and the levels still to march, as bits. */
  private sun: Direction = [0, 0, 0];
  private pending = 0;
  private strength = -1;
  /** The level last built. */
  private last = 0;

  constructor(private readonly device: GPUDevice, private readonly body: Body, private readonly producer: HeightSource, private readonly paint: PaintStore) {
    // The last then reaches some 59 degrees round the body.
    const coarsest = Math.min(COARSEST, body.radius / 115);
    this.spacings = Array.from({ length: LEVELS }, (_, level) => coarsest / 4 ** (LEVELS - 1 - level));
    const buffer = (label: string, size: number, usage: number): GPUBuffer =>
      device.createBuffer({ label, size, usage: usage | GPUBufferUsage.COPY_DST });
    const texels = device.createBuffer({ label: "relief texels", size: SLOTS * TEXELS * 8, usage: GPUBufferUsage.STORAGE });
    const light = (label: string, layers: number): GPUTextureView => device.createTexture({
      label, size: [SIDE, SIDE, layers], format: "rgba16float",
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    }).createView({ dimension: "2d-array" });
    this.map = light("relief light", SLOTS);
    this.strikeMap = light("relief strike light", STRIKES);
    this.params = buffer("relief windows", PARAMS * 4, GPUBufferUsage.UNIFORM);
    this.tile = buffer("relief tile", producer.frameBytes, GPUBufferUsage.UNIFORM);
    this.fill = buffer("relief fill", 16, GPUBufferUsage.UNIFORM);
    this.painted = buffer("relief paint", this.paintData.byteLength, GPUBufferUsage.STORAGE);
    this.march = buffer("relief march", MARCH * 4, GPUBufferUsage.UNIFORM);
    this.gpuBytes = texels.size + (SLOTS + STRIKES) * TEXELS * 8 + this.painted.size + this.tile.size + this.params.size + (1 + STRIKES) * this.march.size;

    const pipeline = (code: string, entryPoint: string): GPUComputePipeline => device.createComputePipeline({
      label: entryPoint, layout: "auto", compute: { module: device.createShaderModule({ label: entryPoint, code }), entryPoint },
    });
    const group = (of: GPUComputePipeline, entries: [number, GPUBindingResource][]): GPUBindGroup =>
      device.createBindGroup({ layout: of.getBindGroupLayout(0), entries: entries.map(([binding, resource]) => ({ binding, resource })) });
    this.heights = pipeline(producer.reliefCode, "relief_heights");
    const march = `${bodyWgsl(body)}${lookupShader}\n${marchShader}`.replaceAll("${SIDE}", String(SIDE))
      .replace("${HIGHEST}", (body.maxHeight + 100).toFixed(1));
    this.openness = pipeline(march, "openness");
    this.sunMarch = pipeline(march, "sun");
    this.heightGroup = group(this.heights, [[0, { buffer: this.tile }], [8, { buffer: this.fill }], [9, { buffer: texels }], [10, { buffer: this.painted }]]);
    this.openGroup = group(this.openness, [[0, { buffer: this.march }], [1, { buffer: texels }]]);
    this.sunGroup = group(this.sunMarch, [[0, { buffer: this.march }], [1, { buffer: texels }], [2, this.map]]);
    this.strikeMarch = pipeline(march, "strike");
    this.strikes = Array.from({ length: STRIKES }, () => {
      const own = buffer("relief strike", MARCH * 4, GPUBufferUsage.UNIFORM);
      return { march: own, group: group(this.strikeMarch, [[0, { buffer: own }], [1, { buffer: texels }], [2, this.strikeMap]]) };
    });
  }

  /** Every window has been filled once, or the camera is too high to need them. */
  get settled(): boolean {
    return this.strength === 0 || this.windows.every((w) => w.spacing > 0);
  }

  /** Has the windows that reshaped ground shows in filled again. */
  invalidate(regions: readonly ChangedRegion[]): void {
    const building = this.job?.build ? this.job.target : null;
    for (const w of building ? [...this.windows, building] : this.windows) {
      if (w.spacing === 0 || w.dirty) continue;
      // Anything narrower than a texel is lost in it anyway.
      w.dirty = regions.some((r) => r.reshapes && 2 * r.radius > w.spacing &&
        Math.hypot(w.centre[0] - r.centre[0], w.centre[1] - r.centre[1], w.centre[2] - r.centre[2]) * this.body.radius < r.radius + SIDE * w.spacing * 0.71);
    }
  }

  /**
   * Records at most one band of work; nothing while the camera, light and ground stand still.
   * `light` is from the camera to the main light, whose shadows the land casts. The shadows of
   * a `strike`, metres from the planet's centre, are made at once when it is another array.
   */
  update(view: ViewState, light: Vec3, encoder: GPUCommandEncoder, strike: Vec3 | null = null): void {
    const altitude = view.altitudeSea;
    const strength = altitude === null ? 0 : 1 - smoothstep(60_000, 200_000, altitude);
    if (strength !== this.strength) {
      this.strength = strength;
      this.writeParams();
    }
    if (strength === 0) return;
    this.job ??= this.nextJob(view, light);
    if (this.job) this.step(this.job, encoder);
    if (strike) this.strike(strike, encoder);
  }

  private strike(from: Vec3, encoder: GPUCommandEncoder): void {
    const now = [from, ...this.windows];
    if (now.every((part, i) => part === this.struck[i])) return;
    this.struck = now;
    const pass = encoder.beginComputePass({ label: "relief strike" });
    pass.setPipeline(this.strikeMarch);
    this.strikes.forEach(({ march, group }, level) => {
      this.packMarch(this.windows[level], from, level, 0);
      this.device.queue.writeBuffer(march, 0, this.marchFloats);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(SIDE / 8, SIDE / 8);
    });
    pass.end();
  }

  /** `March` of march.wgsl. */
  private packMarch(target: Window, light: Vec3, level: number, row: number): void {
    const floats = this.marchFloats, words = this.marchWords;
    this.windows.forEach((w, k) => packWindow(floats, words, k * WINDOW, w));
    packWindow(floats, words, LEVELS * WINDOW, target);
    floats.set(light, (LEVELS + 1) * WINDOW);
    words[(LEVELS + 1) * WINDOW + 3] = level;
    words[(LEVELS + 1) * WINDOW + 4] = row;
  }

  private nextJob(view: ViewState, light: Vec3): Job | null {
    const at = unit(view.surfacePos[0], view.surfacePos[1], view.surfacePos[2]);
    if (this.pending === 0) {
      const sun = unit(light[0], light[1], light[2]);
      if (Math.hypot(sun[0] - this.sun[0], sun[1] - this.sun[1], sun[2] - this.sun[2]) > SUN_STEP) {
        this.sun = sun;
        this.pending = (1 << LEVELS) - 1;
      }
    }
    // Round robin, so that a window that stays dirty does not starve the others.
    // The first round goes coarsest first: finer windows march on into coarser ones.
    for (let n = 1; n <= LEVELS; n++) {
      const level = (this.last - n + LEVELS) % LEVELS;
      const old = this.windows[level];
      const off = offCentre(this.body.radius, old, at);
      const side = SIDE * this.spacings[level];
      if (off <= side / 8 && !old.dirty) continue;
      const target = around(this.body.radius, old, at, this.spacings[level], this.spare);
      const angle = (side * 0.75) / this.body.radius;
      this.last = level;
      return { level, target, stage: Stage.Heights, row: 0, build: true, whole: off > side / 2, painted: this.paint.touches(target.centre, angle) };
    }
    if (this.pending === 0) return null;
    const level = 31 - Math.clz32(this.pending);
    return { level, target: this.windows[level], stage: Stage.Sun, row: 0, build: false, whole: false, painted: false };
  }

  private step(job: Job, encoder: GPUCommandEncoder): void {
    const { target, row, stage } = job;
    const rows = job.whole ? SIDE : stage === Stage.Sun ? SUN_BAND : BAND;
    let pipeline: GPUComputePipeline, group: GPUBindGroup;
    if (stage === Stage.Heights) {
      if (row === 0) {
        this.device.queue.writeBuffer(this.tile, 0, this.producer.frameData(target.centre, target.axisU, target.axisV, target.spacing));
      }
      if (job.painted) this.writePaint(target, row, rows);
      this.fillData.set([row, target.slot, SIDE, 0]);
      this.device.queue.writeBuffer(this.fill, 0, this.fillData);
      if (!job.painted && row === 0) encoder.clearBuffer(this.painted);
      pipeline = this.heights;
      group = this.heightGroup;
    } else {
      this.packMarch(target, this.sun, job.level, row);
      this.device.queue.writeBuffer(this.march, 0, this.marchFloats);
      [pipeline, group] = stage === Stage.Openness ? [this.openness, this.openGroup] : [this.sunMarch, this.sunGroup];
    }
    const pass = encoder.beginComputePass({ label: "relief" });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(SIDE / 8, rows / 8);
    pass.end();

    job.row += rows;
    if (job.row < SIDE) return;
    job.row = 0;
    if (stage !== Stage.Sun) {
      job.stage++;
      return;
    }
    this.job = null;
    if (!job.build) {
      this.pending &= ~(1 << job.level);
      return;
    }
    this.spare = this.windows[job.level].slot;
    this.windows[job.level] = target;
    // The finer windows marched into the old one.
    this.pending = (this.pending & ~(1 << job.level)) | ((1 << job.level) - 1);
    this.writeParams();
  }

  private writeParams(): void {
    this.windows.forEach((w, k) => packWindow(this.paramFloats, this.paramWords, k * WINDOW, w));
    this.paramFloats[LEVELS * WINDOW] = this.strength;
    this.device.queue.writeBuffer(this.params, 0, this.paramFloats);
  }

  /** Samples the painted offset, calm and biome shares of `rows` rows from `first`. */
  private writePaint(w: Window, first: number, rows: number): void {
    const { sample, paintData, paintBytes } = this;
    // The terrain level whose vertices lie about as far apart as the texels.
    const level = Math.round(Math.log2((2 * this.body.radius) / (TILE_QUADS * w.spacing)));
    const step = w.spacing / this.body.radius;
    const dir: Direction = [0, 0, 0];
    const { centre: c, axisU: u, axisV: v } = w;
    for (let j = first; j < first + rows; j++) {
      const b = (j + 0.5 - SIDE / 2) * step;
      for (let i = 0; i < SIDE; i++) {
        const a = (i + 0.5 - SIDE / 2) * step;
        const k = 1 / Math.hypot(1, a, b);
        for (let n = 0; n < 3; n++) dir[n] = (c[n] + a * u[n] + b * v[n]) * k;
        const found = this.paint.sample(dir, level, sample);
        const at = PAINT_WORDS * (j * SIDE + i);
        paintData[at] = found ? sample[HEIGHT] : 0;
        paintData[at + 1] = found ? sample[CALM] : 0;
        for (let n = 0; n < 10; n++) paintBytes[4 * (at + 2) + n] = found ? Math.round(sample[BIOME + n] * 255) : 0;
      }
    }
    const from = PAINT_WORDS * first * SIDE;
    this.device.queue.writeBuffer(this.painted, from * 4, paintData, from, PAINT_WORDS * rows * SIDE);
  }
}
