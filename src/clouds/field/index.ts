import type { Body } from "../../bodies/body.ts";
import type { CloudField, Vec3, ViewState } from "../../contracts.ts";
import { cross, dot, normalize } from "../../nav/math.ts";
import type { ChangedRegion } from "../../vector/types.ts";
import bakeSource from "./bake.wgsl" with { type: "text" };
import { CloudDrift } from "./drift.ts";
import densitySource from "./density.wgsl" with { type: "text" };
import generateSource from "./generate.wgsl" with { type: "text" };
import shadowSource from "./shadow.wgsl" with { type: "text" };
import noiseSource from "../../weather/noise.wgsl" with { type: "text" };
import type { Climate } from "../../weather/systems.ts";
import { Weather, WEATHER, WEATHER_LEVELS } from "../../weather/index.ts";

const SHAPE = 128;
const DETAIL = 32;
/** Metres after which each noise sample repeats: shape, mesoscale shape, detail. */
const TILES = [9_000, 41_000, 1_100] as const;
/** Metres per second each sample creeps through the pattern, which is how clouds evolve. */
const CREEP: readonly Vec3[] = [[0, 0, 0], [1.6, -1.1, 0.7], [1.8, 1.4, -2.2]];
/** Metres the noise is moved, chosen so that the player starts in sunlight between cumulus. */
const NOISE_SHIFT: Vec3 = [652, -2_620, 0];
/** m/s at the equator at which wind coordinates turn; the noise drifts in them by what the local wind differs, see drift.ts. */
const WIND = 15;
/** Quiet time after a change of climate or ground before the weather map is remade. */
const SETTLE_MS = 700;
/** Measured from the generated volumes, per mip level. */
const SHAPE_STATS = { mean: 0.6646, variance: [0.0336, 0.0332, 0.0317, 0.0274, 0.0179, 0.0058, 0.0006, 0] };
const DETAIL_STATS = { mean: 0.4715, variance: [0.0233, 0.0209, 0.0155, 0.007, 0.0005, 0] };

const MAP = 512;
const GLOBE_ROWS = 256;
/**
 * The local shadow maps: metres across, the grid the centre is snapped to, the
 * most it lies from the camera towards the sun, and the move of the camera after
 * which an old map is of no use.
 */
const MAPS = [
  { extent: 40_000, grid: 2_000, shift: 0, jump: 12_000 },
  // A low sun shades the air by clouds far off on its side: a ray at 1 degree
  // reaches the cloud base after 60 km.
  { extent: 200_000, grid: 10_000, shift: 50_000, jump: 50_000 },
] as const;
const SLICES = 16;
/** Between these altitudes the clouds pass from their near form to their form seen from orbit. */
const ORBIT_FROM = 20_000;
const ORBIT_FULL = 150_000;
/** Above this the local shadow maps are not worth keeping. */
const LOCAL_ALTITUDE = 60_000;
/** Metres above the sea of the cloud base that the shadow maps are laid out on. */
const SHADOW_BASE = 1_300;
const PARAMS_FLOATS = 96;
const SHADOW_FLOATS = 60;

/** Rows of a rotation by `a` about x after `b` about z, so no noise lattice lines up with the planet's axes. */
function tilt(a: number, b: number): readonly [Vec3, Vec3, Vec3] {
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  return [[cb, -sb, 0], [ca * sb, ca * cb, -sa], [sa * sb, sa * cb, ca]];
}
const TILTS = [tilt(0.61, 0.37), tilt(1.13, 2.29), tilt(2.47, 4.05)] as const;
const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const;

/** Writes a mat3x3f given by its rows. */
function writeRows(out: Float32Array, at: number, rows: readonly [Vec3, Vec3, Vec3]): void {
  for (let column = 0; column < 3; column++) {
    for (let row = 0; row < 3; row++) out[at + column * 4 + row] = rows[row][column];
  }
}

/** Radians by which the winds have turned the pattern about the spin axis. */
export const windAngle = (radius: number, drift: number): number => ((WIND * drift) / radius) % (2 * Math.PI);

/** Fills cloud_Params for a viewer at `camQ`; `spin` maps its offsets to wind coordinates. */
function writeParams(out: Float32Array, camQ: Vec3, spin: readonly [Vec3, Vec3, Vec3], time: number, stable: number, phases: Float32Array): void {
  out.set(camQ, 0);
  out.set(phases, 64);
  out[55] = Math.max(0, stable);
  writeRows(out, 4, spin);
  TILTS.forEach((rows, i) => {
    const period = TILES[i];
    const scaled = rows.map((r) => [0, 1, 2].map((c) => (r[0] * spin[0][c] + r[1] * spin[1][c] + r[2] * spin[2][c]) / period)) as unknown as [Vec3, Vec3, Vec3];
    writeRows(out, 16 + 12 * i, scaled);
    for (let c = 0; c < 3; c++) {
      const x = (dot(rows[c], camQ) + dot(rows[c], NOISE_SHIFT) + CREEP[i][c] * time) / period;
      out[52 + 4 * i + c] = x - Math.floor(x);
    }
  });
}

interface ShadowMap {
  /** The camera's vertical when it was planned. */
  readonly at: Vec3;
  readonly centre: Vec3;
  readonly u: Vec3;
  readonly v: Vec3;
  readonly sun: Vec3;
  readonly time: number;
  /** The weather's drift then. */
  readonly drift: number;
  /** Repaints of the weather map it was made from. */
  readonly painting: number;
}

/** One of MAPS: what bakes it, and what the atlas holds of it. */
interface LocalMap {
  readonly bake: GPUBuffer;
  readonly params: GPUBuffer;
  readonly group: GPUBindGroup;
  readonly field: GPUBindGroup;
  front: ShadowMap | null;
}

export class Clouds implements CloudField {
  readonly wgsl: string;
  readonly layout: GPUBindGroupLayout;
  readonly bindGroup: GPUBindGroup;
  readonly shadow: CloudField["shadow"];
  readonly gpuBytes: number;
  readonly weather: Weather;
  /** False on a planet without clouds, which then cast no shadow. */
  present = true;

  private readonly drifting: CloudDrift;
  private paintings = 0;
  private readonly planetShadow: { pipeline: GPUComputePipeline; group: GPUBindGroup };
  private readonly params = new Float32Array(PARAMS_FLOATS);
  private readonly paramsBuffer: GPUBuffer;
  private readonly bakeParams = new Float32Array(PARAMS_FLOATS);
  private readonly bake = new Float32Array(16);
  private readonly bakeRow = new Uint32Array(1);
  private readonly shadowData = new Float32Array(SHADOW_FLOATS);
  private readonly shadowBuffer: GPUBuffer;
  private readonly atlas: GPUTexture;
  private readonly back: GPUTexture;
  private readonly baking: { pipeline: GPUComputePipeline; empty: GPUBindGroup };
  private readonly maps: readonly LocalMap[];
  /** The map being made a slice at a time, and the one that last was. */
  private pending: { index: number; map: ShadowMap } | null = null;
  private last = 1;
  private slice = 0;
  /** `time - weatherTime` of the last frame: it changes when the clock is set. */
  private clockOffset = 0;
  private setting = false;
  /** When the climate or ground last changed, 0 once the changes have paused. */
  private changed = 0;
  /** The climate is to be read again. */
  private climate = false;

  constructor(private readonly device: GPUDevice, private readonly body: Body, climateAt: Climate, heightAt: (dir: Vec3) => number) {
    const constants: Record<string, string> = {
      TEXEL_A: (TILES[0] / SHAPE).toFixed(3),
      TEXEL_B: (TILES[1] / SHAPE).toFixed(3),
      TEXEL_D: (TILES[2] / DETAIL).toFixed(3),
      SHAPE_MEAN: SHAPE_STATS.mean.toFixed(5),
      DETAIL_MEAN: DETAIL_STATS.mean.toFixed(5),
      SHAPE_VAR: SHAPE_STATS.variance.map((v) => v.toFixed(6)).join(", "),
      DETAIL_VAR: DETAIL_STATS.variance.map((v) => v.toFixed(6)).join(", "),
    };
    this.wgsl = densitySource.replace(/\$\{(\w+)\}/g, (_, name: string) => constants[name]);

    const buffer = (size: number, usage: number) => device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    this.paramsBuffer = buffer(PARAMS_FLOATS * 4, GPUBufferUsage.UNIFORM);
    this.shadowBuffer = buffer(SHADOW_FLOATS * 4, GPUBufferUsage.UNIFORM);

    const volume = (size: number) => device.createTexture({
      size: [size, size, size],
      dimension: "3d",
      format: "r8unorm",
      mipLevelCount: Math.log2(size) + 1,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    const shape = volume(SHAPE);
    const detail = volume(DETAIL);
    const weather = device.createTexture({
      size: [WEATHER, WEATHER, 6],
      format: "rgba8unorm",
      mipLevelCount: WEATHER_LEVELS,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
    });
    this.generate(shape, detail);
    this.weather = new Weather(device, body, climateAt, heightAt, weather);
    this.drifting = new CloudDrift(device, body, this.weather, WIND);

    const visibility = GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE;
    this.layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility, buffer: { type: "uniform" } },
        { binding: 1, visibility, texture: { viewDimension: "cube" } },
        { binding: 2, visibility, texture: { viewDimension: "3d" } },
        { binding: 3, visibility, texture: { viewDimension: "3d" } },
        { binding: 4, visibility, sampler: {} },
        { binding: 5, visibility, texture: { viewDimension: "cube-array" } },
      ],
    });
    const sampler = device.createSampler({
      addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat",
      magFilter: "linear", minFilter: "linear", mipmapFilter: "linear",
    });
    const cube = weather.createView({ dimension: "cube" });
    const fieldGroup = (params: GPUBuffer) => device.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer: params } },
        { binding: 1, resource: cube },
        { binding: 2, resource: shape.createView() },
        { binding: 3, resource: detail.createView() },
        { binding: 4, resource: sampler },
        { binding: 5, resource: this.drifting.view },
      ],
    });
    this.bindGroup = fieldGroup(this.paramsBuffer);

    this.atlas = device.createTexture({
      size: [MAP, MAPS.length * MAP + GLOBE_ROWS],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.back = device.createTexture({
      size: [MAP, MAP],
      format: "rgba8unorm",
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
    });
    this.shadow = { wgsl: shadowSource, map: this.atlas.createView(), params: this.shadowBuffer };

    const bakeModule = device.createShaderModule({ code: this.wgsl + shadowSource + bakeSource });
    const bakeLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, storageTexture: { format: "rgba8unorm" } },
      ],
    });
    const emptyLayout = device.createBindGroupLayout({ entries: [] });
    this.baking = {
      pipeline: device.createComputePipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [bakeLayout, emptyLayout, emptyLayout, this.layout] }),
        compute: { module: bakeModule, entryPoint: "shadow" },
      }),
      empty: device.createBindGroup({ layout: emptyLayout, entries: [] }),
    };
    // Each has its own parameters, as both can be made in one frame.
    this.maps = MAPS.map(() => {
      const bake = buffer(64, GPUBufferUsage.UNIFORM);
      const params = buffer(PARAMS_FLOATS * 4, GPUBufferUsage.UNIFORM);
      const group = device.createBindGroup({
        layout: bakeLayout,
        entries: [
          { binding: 0, resource: { buffer: bake } },
          { binding: 1, resource: this.back.createView() },
        ],
      });
      return { bake, params, group, field: fieldGroup(params), front: null };
    });

    const planet = device.createComputePipeline({ layout: "auto", compute: { module: bakeModule, entryPoint: "planet" } });
    this.planetShadow = {
      pipeline: planet,
      group: device.createBindGroup({
        layout: planet.getBindGroupLayout(0),
        entries: [
          { binding: 1, resource: this.atlas.createView() },
          { binding: 2, resource: cube },
          { binding: 3, resource: sampler },
        ],
      }),
    };

    const volumeBytes = (size: number) => (8 * size ** 3 - 1) / 7;
    const weatherBytes = Array.from({ length: WEATHER_LEVELS }, (_, i) => 24 * (WEATHER >> i) ** 2).reduce((a, b) => a + b);
    this.gpuBytes = volumeBytes(SHAPE) + volumeBytes(DETAIL) + weatherBytes + this.weather.gpuBytes
      + 4 * MAP * ((MAPS.length + 1) * MAP + GLOBE_ROWS) + (MAPS.length + 1) * PARAMS_FLOATS * 4
      + MAPS.length * 64 + SHADOW_FLOATS * 4 + this.drifting.gpuBytes;
  }

  /** Metres per drift second of the clouds over the camera, surface axes. */
  get velocity(): Vec3 {
    return this.drifting.velocity;
  }

  /** The weather map shows the climate, the ground and the controls as they are. */
  get settled(): boolean {
    return this.changed === 0 && !this.weather.regrounding && !this.weather.repainting;
  }

  /** The climate or the ground was repainted; the weather follows once the changes pause. */
  paintChanged(regions: readonly ChangedRegion[], climate: boolean): void {
    const reshaped = regions.filter((r) => r.reshapes);
    if (!climate && reshaped.length === 0) return;
    this.climate ||= climate;
    this.weather.reground(reshaped);
    this.changed = performance.now();
  }

  /** The planet's shadow is behind the weather map. */
  private unshaded = false;

  /** `light` is from the camera to the main light, whose shadows the clouds cast. */
  update(view: ViewState, light: Vec3, encoder: GPUCommandEncoder): void {
    const weather = this.weather;
    if (this.changed === 0) {
      weather.readGround();
    } else if (performance.now() - this.changed > SETTLE_MS) {
      this.changed = 0;
      if (this.climate) weather.sampleClimate();
      this.climate = false;
    }
    if (weather.update(view.weatherTime, view.sunOffset, this.spinAt, encoder)) {
      this.paintings++;
      this.unshaded = true;
    }
    // What is only for the picture waits while the clouds are not drawn: the weather goes on.
    if (this.unshaded && this.present) {
      this.unshaded = false;
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.planetShadow.pipeline);
      pass.setBindGroup(0, this.planetShadow.group);
      pass.dispatchWorkgroups(MAP / 8, GLOBE_ROWS / 8);
      pass.end();
    }
    const time = weather.time;
    // The wind turns the whole pattern about the spin axis.
    const angle = windAngle(this.body.radius, weather.drift);
    const c = Math.cos(angle), s = Math.sin(angle);
    const spin = [[c, s, 0], [-s, c, 0], [0, 0, 1]] as const;
    const wind = (p: Vec3): Vec3 => [dot(spin[0], p), dot(spin[1], p), p[2]];
    const camQ = wind(view.surfacePos);
    const sun = wind(normalize(light));

    if (this.present) this.drifting.update(view.surfacePos, encoder);
    writeParams(this.params, camQ, spin, time, weather.settings.stability, this.drifting.phases);
    const radius = Math.hypot(camQ[0], camQ[1], camQ[2]);
    const t = Math.min(1, Math.max(0, (radius - this.body.radius - ORBIT_FROM) / (ORBIT_FULL - ORBIT_FROM)));
    this.params[3] = t * t * (3 - 2 * t);
    this.device.queue.writeBuffer(this.paramsBuffer, 0, this.params);
    if (radius - this.body.radius > LOCAL_ALTITUDE || !this.present) {
      this.dropMaps();
    } else {
      // A set clock moves the sun at once, so the old maps are no use. While it
      // keeps being set, as a slider does, they follow a slice at a time.
      const offset = view.time - view.weatherTime;
      const set = Math.abs(offset - this.clockOffset) > 1;
      if (set && !this.setting) this.dropMaps();
      this.setting = set;
      this.clockOffset = offset;
      this.updateShadows(camQ, sun, time, encoder);
    }

    // cloud_Shadow in shadow.wgsl.
    const d = this.shadowData;
    d.fill(0);
    // How the clouds move within wind coordinates, by which a map lags.
    const v = this.velocity;
    const slip: Vec3 = [
      dot(spin[0], v) + (WIND * camQ[1]) / radius,
      dot(spin[1], v) - (WIND * camQ[0]) / radius,
      v[2],
    ];
    this.maps.forEach(({ front: map }, index) => {
      if (!map) return;
      const at = 20 * index;
      const axes = [map.u, map.v, map.centre] as const;
      const rows = axes.map((a) => [0, 1, 2].map((i) => a[0] * spin[0][i] + a[1] * spin[1][i] + a[2] * spin[2][i])) as unknown as [Vec3, Vec3, Vec3];
      writeRows(d, at, rows);
      const lag = weather.drift - map.drift;
      const from: Vec3 = [camQ[0] - slip[0] * lag, camQ[1] - slip[1] * lag, camQ[2] - slip[2] * lag];
      d.set([dot(map.u, from), dot(map.v, from), dot(map.centre, from) - (this.body.radius + SHADOW_BASE)], at + 12);
      d[at + 15] = MAPS[index].extent;
      d.set([dot(map.u, map.sun), dot(map.v, map.sun), dot(map.centre, map.sun)], at + 16);
    });
    writeRows(d, 40, spin);
    d.set(camQ, 52);
    d[55] = this.body.radius + SHADOW_BASE;
    d.set(sun, 56);
    d[59] = this.present ? 1 : 0;
    this.device.queue.writeBuffer(this.shadowBuffer, 0, d);
  }

  /** `windAngle` of this body, for the weather map. */
  private readonly spinAt = (drift: number): number => windAngle(this.body.radius, drift);

  private dropMaps(): void {
    for (const local of this.maps) local.front = null;
    this.pending = null;
  }

  /**
   * Recomputes one local map at a time, a slice per frame, into a back texture,
   * then copies it into the atlas.
   */
  private updateShadows(camQ: Vec3, sun: Vec3, time: number, encoder: GPUCommandEncoder): void {
    const up = normalize(camQ);
    // A map that is missing, or left behind by a jump, is made whole at once.
    let whole = false;
    this.maps.forEach(({ front }, index) => {
      if (front && dot(front.at, up) >= Math.cos(MAPS[index].jump / this.body.radius)) return;
      const map = this.planMap(index, up, sun, time);
      this.startMap(index, map);
      this.bakeSlices(index, 0, SLICES, encoder);
      this.showMap(index, map, encoder);
      whole = true;
    });
    if (whole) {
      // The back texture no longer holds what was pending.
      this.pending = null;
      return;
    }
    if (!this.pending) {
      // The other map goes first, so a sun that keeps both out of date starves neither.
      for (const index of [1 - this.last, this.last]) {
        const front = this.maps[index].front!;
        const map = this.planMap(index, up, sun, time);
        const stale = Math.hypot(map.centre[0] - front.centre[0], map.centre[1] - front.centre[1], map.centre[2] - front.centre[2]) > 1e-9
          || dot(sun, front.sun) < Math.cos(0.003)
          || Math.abs(time - front.time) > 20
          || front.painting !== this.paintings;
        if (!stale) continue;
        this.startMap(index, map);
        this.pending = { index, map };
        this.last = index;
        this.slice = 0;
        break;
      }
      if (!this.pending) return;
    }
    const { index, map } = this.pending;
    this.bakeSlices(index, this.slice, 1, encoder);
    if (++this.slice < SLICES) return;
    this.showMap(index, map, encoder);
    this.pending = null;
  }

  /** Where map `index` belongs now, and what it is to be made from. */
  private planMap(index: number, up: Vec3, sun: Vec3, time: number): ShadowMap {
    const { grid, shift } = MAPS[index];
    const mu = dot(up, sun);
    // Metres along the ground to where the ray to the sun reaches the cloud base.
    const { radius } = this.body;
    const reach = Math.hypot(radius * mu, Math.sqrt((radius + SHADOW_BASE) ** 2 - radius ** 2)) - radius * mu;
    const towards = Math.min(reach, shift);
    // Snapped to a grid, so the map returns to the same place.
    const centre = normalize(up.map((x, i) => Math.round((x * radius + (sun[i] - x * mu) * towards) / grid)) as unknown as Vec3);
    const u = normalize(cross(Math.abs(centre[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], centre));
    return { at: up, centre, u, v: cross(centre, u), sun, time, drift: this.weather.drift, painting: this.paintings };
  }

  private startMap(index: number, map: ShadowMap): void {
    const { bake, params } = this.maps[index];
    const { centre } = map;
    const base = this.body.radius + SHADOW_BASE;
    const origin: Vec3 = [centre[0] * base, centre[1] * base, centre[2] * base];
    writeParams(this.bakeParams, origin, IDENTITY as unknown as [Vec3, Vec3, Vec3], map.time, this.weather.settings.stability, this.drifting.phases);
    this.device.queue.writeBuffer(params, 0, this.bakeParams);
    const b = this.bake;
    b.set(map.u, 0);
    b[3] = MAPS[index].extent;
    b.set(map.v, 4);
    b[7] = base;
    b.set(centre, 8);
    b.set(map.sun, 12);
    this.device.queue.writeBuffer(bake, 0, b);
  }

  private bakeSlices(index: number, first: number, count: number, encoder: GPUCommandEncoder): void {
    const { bake, group, field } = this.maps[index];
    // Bake.row, the last word.
    this.bakeRow[0] = (first * MAP) / SLICES;
    this.device.queue.writeBuffer(bake, 60, this.bakeRow);

    const { pipeline, empty } = this.baking;
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.setBindGroup(1, empty);
    pass.setBindGroup(2, empty);
    pass.setBindGroup(3, field);
    pass.dispatchWorkgroups(MAP / 8, (count * MAP) / SLICES / 8);
    pass.end();
  }

  private showMap(index: number, map: ShadowMap, encoder: GPUCommandEncoder): void {
    encoder.copyTextureToTexture({ texture: this.back }, { texture: this.atlas, origin: [0, index * MAP] }, [MAP, MAP]);
    this.maps[index].front = map;
  }

  private generate(shape: GPUTexture, detail: GPUTexture): void {
    const device = this.device;
    const module = device.createShaderModule({ code: noiseSource + generateSource });
    const pipeline = (entryPoint: string) => device.createComputePipeline({ layout: "auto", compute: { module, entryPoint } });
    const fill = pipeline("fill"), shrink = pipeline("shrink");
    const temporary: GPUBuffer[] = [];
    const buffer = (size: number, usage: number) => {
      const made = device.createBuffer({ size, usage });
      temporary.push(made);
      return made;
    };
    const group = (of: GPUComputePipeline, entries: [number, GPUBindingResource][]) => device.createBindGroup({
      layout: of.getBindGroupLayout(0),
      entries: entries.map(([binding, resource]) => ({ binding, resource })),
    });
    const encoder = device.createCommandEncoder();
    const run = (of: GPUComputePipeline, bindings: GPUBindGroup, x: number, y: number, z: number) => {
      const pass = encoder.beginComputePass();
      pass.setPipeline(of);
      pass.setBindGroup(0, bindings);
      pass.dispatchWorkgroups(x, y, z);
      pass.end();
    };

    [shape, detail].forEach((texture, kind) => {
      let finer: GPUBuffer | null = null;
      for (let level = 0; level < texture.mipLevelCount; level++) {
        const size = texture.width >> level;
        const rowBytes = Math.ceil(size / 256) * 256;
        const uniform = buffer(8, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
        device.queue.writeBuffer(uniform, 0, new Uint32Array([size, kind]));
        const texels = buffer(rowBytes * size * size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
        const of = finer ? shrink : fill;
        const entries: [number, GPUBindingResource][] = [[0, { buffer: uniform }], [1, { buffer: texels }]];
        if (finer) entries.push([2, { buffer: finer }]);
        run(of, group(of, entries), Math.ceil(size / 16), Math.ceil(size / 4), Math.ceil(size / 4));
        encoder.copyBufferToTexture(
          { buffer: texels, bytesPerRow: rowBytes, rowsPerImage: size },
          { texture, mipLevel: level },
          [size, size, size],
        );
        finer = texels;
      }
    });
    device.queue.submit([encoder.finish()]);
    for (const made of temporary) made.destroy();
  }
}
