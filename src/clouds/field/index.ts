import { PLANET, type CloudField, type Vec3, type ViewState } from "../../contracts.ts";
import bakeSource from "./bake.wgsl" with { type: "text" };
import densitySource from "./density.wgsl" with { type: "text" };
import generateSource from "./generate.wgsl" with { type: "text" };
import shadowSource from "./shadow.wgsl" with { type: "text" };

type Climate = (dir: Vec3, height: number) => { temperature: number; moisture: number };

const WEATHER = 512;
const WEATHER_LEVELS = 8;
const MOIST = 64;
const SHAPE = 128;
const DETAIL = 32;
/** Metres after which each noise sample repeats: shape, mesoscale shape, detail. */
const TILES = [9_000, 41_000, 1_100] as const;
/** Metres per second each sample creeps through the pattern, which is how clouds evolve. */
const CREEP: readonly Vec3[] = [[0, 0, 0], [1.6, -1.1, 0.7], [1.8, 1.4, -2.2]];
/** Metres the noise is moved, chosen so that the player starts in sunlight between cumulus. */
const NOISE_SHIFT: Vec3 = [652, -2_620, 0];
/** Eastward drift at the equator, m/s. */
const WIND = 15;
/** Quiet time after a climate change before the weather map is remade. */
const SETTLE_MS = 700;
/** Measured from the generated volumes, per mip level. */
const SHAPE_STATS = { mean: 0.6646, variance: [0.0336, 0.0332, 0.0317, 0.0274, 0.0179, 0.0058, 0.0006, 0] };
const DETAIL_STATS = { mean: 0.4715, variance: [0.0233, 0.0209, 0.0155, 0.007, 0.0005, 0] };

const MAP = 512;
const PLANET_ROWS = 256;
const EXTENT = 40_000;
const SLICES = 16;
/** Between these altitudes the clouds pass from their near form to their form seen from orbit. */
const ORBIT_FROM = 20_000;
const ORBIT_FULL = 150_000;
/** Above this the local shadow map is not worth keeping. */
const LOCAL_ALTITUDE = 60_000;
/** The map's centre is snapped to this grid, so it returns to the same place. */
const CENTRE_GRID = 2_000;
const BASE_RADIUS = PLANET.radius + 1_300;
const PARAMS_FLOATS = 64;
const SHADOW_FLOATS = 40;

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a: Vec3): Vec3 => {
  const k = 1 / Math.hypot(a[0], a[1], a[2]);
  return [a[0] * k, a[1] * k, a[2] * k];
};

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

/** Fills cloud_Params for a viewer at `camQ`; `spin` maps its offsets to wind coordinates. */
function writeParams(out: Float32Array, camQ: Vec3, spin: readonly [Vec3, Vec3, Vec3], time: number): void {
  out.set(camQ, 0);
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
  readonly centre: Vec3;
  readonly u: Vec3;
  readonly v: Vec3;
  readonly sun: Vec3;
  readonly time: number;
}

export class Clouds implements CloudField {
  readonly wgsl: string;
  readonly layout: GPUBindGroupLayout;
  readonly bindGroup: GPUBindGroup;
  readonly shadow: CloudField["shadow"];
  readonly gpuBytes: number;

  private readonly params = new Float32Array(PARAMS_FLOATS);
  private readonly paramsBuffer: GPUBuffer;
  private readonly bakeParams = new Float32Array(PARAMS_FLOATS);
  private readonly bakeParamsBuffer: GPUBuffer;
  private readonly bake = new Float32Array(16);
  private readonly bakeBuffer: GPUBuffer;
  private readonly shadowData = new Float32Array(SHADOW_FLOATS);
  private readonly shadowBuffer: GPUBuffer;
  private readonly atlas: GPUTexture;
  private readonly back: GPUTexture;
  private readonly baking: { pipeline: GPUComputePipeline; group: GPUBindGroup; field: GPUBindGroup; empty: GPUBindGroup };
  private front: ShadowMap | null = null;
  private pending: ShadowMap | null = null;
  private slice = 0;
  /** `time - weatherTime` of the last frame: it changes when the clock is set. */
  private clockOffset = 0;
  private setting = false;
  /** Remakes the weather map from the climate as it is now. */
  private readonly paintWeather: () => void;
  /** When the climate last changed, 0 once the weather shows it. */
  private changed = 0;

  constructor(private readonly device: GPUDevice, climateAt: Climate) {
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
    this.bakeParamsBuffer = buffer(PARAMS_FLOATS * 4, GPUBufferUsage.UNIFORM);
    this.bakeBuffer = buffer(64, GPUBufferUsage.UNIFORM);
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
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    this.generate(shape, detail);
    this.paintWeather = this.weatherPainter(weather, climateAt);
    this.paintWeather();

    const visibility = GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE;
    this.layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility, buffer: { type: "uniform" } },
        { binding: 1, visibility, texture: { viewDimension: "cube" } },
        { binding: 2, visibility, texture: { viewDimension: "3d" } },
        { binding: 3, visibility, texture: { viewDimension: "3d" } },
        { binding: 4, visibility, sampler: {} },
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
      ],
    });
    this.bindGroup = fieldGroup(this.paramsBuffer);

    this.atlas = device.createTexture({
      size: [MAP, MAP + PLANET_ROWS],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.back = device.createTexture({
      size: [MAP, MAP],
      format: "rgba8unorm",
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
    });
    this.shadow = { wgsl: shadowSource, map: this.atlas.createView(), params: this.shadowBuffer };

    const bakeModule = device.createShaderModule({ code: this.wgsl + bakeSource });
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
      group: device.createBindGroup({
        layout: bakeLayout,
        entries: [
          { binding: 0, resource: { buffer: this.bakeBuffer } },
          { binding: 1, resource: this.back.createView() },
        ],
      }),
      field: fieldGroup(this.bakeParamsBuffer),
      empty: device.createBindGroup({ layout: emptyLayout, entries: [] }),
    };

    const planet = device.createComputePipeline({ layout: "auto", compute: { module: bakeModule, entryPoint: "planet" } });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(planet);
    pass.setBindGroup(0, device.createBindGroup({
      layout: planet.getBindGroupLayout(0),
      entries: [
        { binding: 1, resource: this.atlas.createView() },
        { binding: 2, resource: cube },
        { binding: 3, resource: sampler },
      ],
    }));
    pass.dispatchWorkgroups(MAP / 8, PLANET_ROWS / 8);
    pass.end();
    device.queue.submit([encoder.finish()]);

    const volumeBytes = (size: number) => (8 * size ** 3 - 1) / 7;
    const weatherBytes = Array.from({ length: WEATHER_LEVELS }, (_, i) => 24 * (WEATHER >> i) ** 2).reduce((a, b) => a + b);
    this.gpuBytes = volumeBytes(SHAPE) + volumeBytes(DETAIL) + weatherBytes + 4 * MAP * (2 * MAP + PLANET_ROWS)
      + 2 * PARAMS_FLOATS * 4 + 64 + SHADOW_FLOATS * 4;
  }

  /** The climate was repainted; the weather follows once the changes pause. */
  climateChanged(): void {
    this.changed = performance.now();
  }

  update(view: ViewState, encoder: GPUCommandEncoder): void {
    if (this.changed > 0 && performance.now() - this.changed > SETTLE_MS) {
      this.changed = 0;
      this.paintWeather();
      this.front = this.pending = null;
    }
    // The wind turns the whole pattern about the spin axis.
    const angle = ((WIND * view.weatherTime) / PLANET.radius) % (2 * Math.PI);
    const c = Math.cos(angle), s = Math.sin(angle);
    const spin = [[c, s, 0], [-s, c, 0], [0, 0, 1]] as const;
    const wind = (p: Vec3): Vec3 => [dot(spin[0], p), dot(spin[1], p), p[2]];
    const camQ = wind(view.surfacePos);
    const sun = wind(normalize(view.sunOffset));

    writeParams(this.params, camQ, spin, view.weatherTime);
    const radius = Math.hypot(camQ[0], camQ[1], camQ[2]);
    const t = Math.min(1, Math.max(0, (radius - PLANET.radius - ORBIT_FROM) / (ORBIT_FULL - ORBIT_FROM)));
    this.params[3] = t * t * (3 - 2 * t);
    this.device.queue.writeBuffer(this.paramsBuffer, 0, this.params);
    if (radius - PLANET.radius > LOCAL_ALTITUDE) {
      this.front = this.pending = null;
    } else {
      // A set clock moves the sun at once, so the old map is no use. While it keeps
      // being set, as a slider does, the map follows a slice at a time.
      const offset = view.time - view.weatherTime;
      const set = Math.abs(offset - this.clockOffset) > 1;
      if (set && !this.setting) this.front = this.pending = null;
      this.setting = set;
      this.clockOffset = offset;
      this.updateShadow(camQ, sun, view.weatherTime, encoder);
    }

    const d = this.shadowData;
    const map = this.front;
    d.fill(0);
    if (map) {
      const axes = [map.u, map.v, map.centre] as const;
      const rows = axes.map((a) => [0, 1, 2].map((i) => a[0] * spin[0][i] + a[1] * spin[1][i] + a[2] * spin[2][i])) as unknown as [Vec3, Vec3, Vec3];
      writeRows(d, 0, rows);
      d.set([dot(map.u, camQ), dot(map.v, camQ), dot(map.centre, camQ) - BASE_RADIUS], 12);
      d.set([dot(map.u, map.sun), dot(map.v, map.sun), dot(map.centre, map.sun)], 16);
    }
    d[15] = EXTENT;
    d[19] = BASE_RADIUS;
    writeRows(d, 20, spin);
    d.set(camQ, 32);
    d[35] = map ? 1 : 0;
    d.set(sun, 36);
    this.device.queue.writeBuffer(this.shadowBuffer, 0, d);
  }

  /** Recomputes the local map a slice per frame into a back texture, then swaps it in. */
  private updateShadow(camQ: Vec3, sun: Vec3, time: number, encoder: GPUCommandEncoder): void {
    const front = this.front;
    let rows = 1;
    if (!this.pending) {
      const up = normalize(camQ);
      const centre = normalize(up.map((x) => Math.round((x * PLANET.radius) / CENTRE_GRID)) as unknown as Vec3);
      const stale = !front
        || Math.hypot(centre[0] - front.centre[0], centre[1] - front.centre[1], centre[2] - front.centre[2]) > 1e-9
        || dot(sun, front.sun) < Math.cos(0.003)
        || Math.abs(time - front.time) > 20;
      if (!stale) return;
      const u = normalize(cross(Math.abs(centre[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], centre));
      this.pending = { centre, u, v: cross(centre, u), sun, time };
      this.slice = 0;
      const origin: Vec3 = [centre[0] * BASE_RADIUS, centre[1] * BASE_RADIUS, centre[2] * BASE_RADIUS];
      writeParams(this.bakeParams, origin, IDENTITY as unknown as [Vec3, Vec3, Vec3], time);
      this.device.queue.writeBuffer(this.bakeParamsBuffer, 0, this.bakeParams);
      const b = this.bake;
      b.set(u, 0);
      b[3] = EXTENT;
      b.set(this.pending.v, 4);
      b[7] = BASE_RADIUS;
      b.set(centre, 8);
      b.set(sun, 12);
    }
    const map = this.pending;
    // With nothing usable to show, the whole map is made at once.
    if (!front || dot(front.centre, map.centre) < Math.cos(12_000 / PLANET.radius)) rows = SLICES - this.slice;
    new Uint32Array(this.bake.buffer)[15] = (this.slice * MAP) / SLICES;
    this.device.queue.writeBuffer(this.bakeBuffer, 0, this.bake);

    const { pipeline, group, field, empty } = this.baking;
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.setBindGroup(1, empty);
    pass.setBindGroup(2, empty);
    pass.setBindGroup(3, field);
    pass.dispatchWorkgroups(MAP / 8, (rows * MAP) / SLICES / 8);
    pass.end();

    this.slice += rows;
    if (this.slice < SLICES) return;
    encoder.copyTextureToTexture({ texture: this.back }, { texture: this.atlas }, [MAP, MAP]);
    this.front = map;
    this.pending = null;
  }

  private generate(shape: GPUTexture, detail: GPUTexture): void {
    const device = this.device;
    const module = device.createShaderModule({ code: generateSource });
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

  private weatherPainter(weather: GPUTexture, climateAt: Climate): () => void {
    const device = this.device;
    const module = device.createShaderModule({ code: generateSource });
    const pipeline = (entryPoint: string) => device.createComputePipeline({ layout: "auto", compute: { module, entryPoint } });
    const paint = pipeline("weather"), reduce = pipeline("weather_mip");
    const moisture = new Float32Array(6 * MOIST * MOIST);
    const moistureBuffer = device.createBuffer({ size: moisture.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const level = (mip: number) => weather.createView({ dimension: "2d-array", baseMipLevel: mip, mipLevelCount: 1 });
    const group = (of: GPUComputePipeline, entries: [number, GPUBindingResource][]) => device.createBindGroup({
      layout: of.getBindGroupLayout(0),
      entries: entries.map(([binding, resource]) => ({ binding, resource })),
    });
    const painting = group(paint, [[3, { buffer: moistureBuffer }], [4, level(0)]]);
    const reducing = Array.from({ length: WEATHER_LEVELS - 1 }, (_, i) => group(reduce, [[4, level(i + 1)], [5, level(i)]]));
    return () => {
      let at = 0;
      for (let face = 0; face < 6; face++) {
        for (let y = 0; y < MOIST; y++) {
          for (let x = 0; x < MOIST; x++) {
            moisture[at++] = climateAt(cubeDirection(face, ((x + 0.5) / MOIST) * 2 - 1, ((y + 0.5) / MOIST) * 2 - 1), 0).moisture;
          }
        }
      }
      device.queue.writeBuffer(moistureBuffer, 0, moisture);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(paint);
      pass.setBindGroup(0, painting);
      pass.dispatchWorkgroups(WEATHER / 8, WEATHER / 8, 6);
      pass.setPipeline(reduce);
      reducing.forEach((bindings, i) => {
        const groups = Math.ceil((WEATHER >> (i + 1)) / 8);
        pass.setBindGroup(0, bindings);
        pass.dispatchWorkgroups(groups, groups, 6);
      });
      pass.end();
      device.queue.submit([encoder.finish()]);
    };
  }
}

/** Direction of a cube-map texel in WebGPU's face order, as generate.wgsl's face_dir. */
function cubeDirection(face: number, u: number, v: number): Vec3 {
  const faces: Vec3[] = [[1, -v, -u], [-1, -v, u], [u, 1, v], [u, -1, -v], [u, -v, 1], [-u, -v, -1]];
  return normalize(faces[face]);
}
