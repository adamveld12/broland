import {
  FACE_AXIS, FACE_U, FACE_V, TILE_FINE_TEXELS, TILE_QUADS, TILE_SPLIT, TILE_TEXELS,
  type TileId, type TileProducer, type TileTextures, type Vec3,
} from "../contracts.ts";
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { SHAPE_WORDS, shapeConstants } from "../vector/shape.ts";
import { CLIMATE_COUNT, climateTable } from "./biomes.ts";
import biomeShader from "./biomes.wgsl" with { type: "text" };
import landformShader from "./landforms.wgsl" with { type: "text" };
import featureShader from "./features.wgsl" with { type: "text" };
import { densityTables } from "../forest/density.ts";
import { DISC_TILE_BYTES, DISCS_WGSL, writeDiscTile } from "../forest/discs.ts";
import cityShader from "../cities/ground.wgsl" with { type: "text" };
import { layoutWgsl, peakOf, placeIn } from "../cities/layout.ts";
import { MOST, type City, type CitySites } from "../cities/sites.ts";
import { SIDE } from "../cities/bend.ts";
import { packReach } from "../cities/suburbs.ts";
import type { PaintStore } from "../paint/store.ts";
import { fillPaintGrid, PAINT_GRID_BYTES } from "./paint-grid.ts";
import paintShader from "./paint.wgsl" with { type: "text" };
import densityShader from "../forest/density.wgsl" with { type: "text" };
import shader from "./terrain.wgsl" with { type: "text" };
import reliefShader from "../relief/heights.wgsl" with { type: "text" };
import { OCTAVE_COUNT, terrainFor, warpAt, type Terrain } from "./terrain.ts";

/** produce() calls that may be recorded before the queue is submitted. */
const UNIFORM_SLOTS = 512;
/** `Tile` up to its octaves; its cities begin at CITY_AT. */
const CITY_AT = 20;
const CITY_WORDS = 20;
/** Cities whose bends are on the GPU at once: many more than the tiles of one submission have. */
const BENDS = 256;
const HEADER_WORDS = CITY_AT + MOST * CITY_WORDS;
const OCTAVE_WORDS = 8;
const DISC_OFFSET = (HEADER_WORDS + OCTAVE_COUNT * OCTAVE_WORDS) * 4;
export const TILE_BYTES = DISC_OFFSET + DISC_TILE_BYTES;
const GRID = TILE_TEXELS + 4;
/** Samples per side of the detail grid: its texels and a ring for the normals. */
const FINE_GRID = TILE_FINE_TEXELS + 2;
/** Bytes of `struct Point` in terrain.wgsl. */
const POINT_BYTES = 112;
/** Bytes of `struct Held` there, and the vertex rows of its `spread` buffer. */
const HELD_BYTES = 112;
const ROWS = 70;
// The warp octaves are sampled at the unwarped centre.
const WARP_OCTAVES = 6;
/** Tiles that may be recorded before the queue is submitted. */
const SHAPE_SLOTS = 16;
/** As SHAPE_SLOTS, for painted tiles. */
const PAINT_SLOTS = 16;

/** Runs a pipeline of 8 x 8 workgroups over `width` x `height` invocations. */
function dispatch(pass: GPUComputePassEncoder, pipeline: GPUComputePipeline, width: number, height = width): void {
  pass.setPipeline(pipeline);
  pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
}

/** The producer's height function for passes of their own: `Tile`, terrain() and what it calls. */
export const terrainCode = (body: Body): string =>
  [bodyWgsl(body), climateTable(), shapeConstants(), biomeShader, densityTables(), densityShader, DISCS_WGSL, featureShader, landformShader, paintShader, layoutWgsl(), cityShader,
    shader.replace("${MIN_HEIGHT}", body.minHeight.toFixed(1)).replace("${MAX_HEIGHT}", body.maxHeight.toFixed(1)).replace("${SPLIT}", String(TILE_SPLIT)).replace("${TEXELS}", String(TILE_FINE_TEXELS))].join("\n");

/** Vector features that shape tiles. */
export interface TileFeatures {
  /** See `pack` in src/vector/shape.ts; returns the words written, 0 if nothing is near. */
  clip(centre: Vec3, radius: number, spacings: readonly number[], out: Float32Array): number;
}

export class PlanetProducer implements TileProducer {
  /** For src/relief. */
  readonly frameBytes = TILE_BYTES;
  private readonly device: GPUDevice;
  private readonly terrain: Terrain;
  private readonly layout: GPUBindGroupLayout;
  private readonly heights: GPUComputePipeline;
  private readonly smoothing: GPUComputePipeline;
  private readonly mesh: GPUComputePipeline;
  private readonly spreading: GPUComputePipeline;
  private readonly detail: GPUComputePipeline;
  private readonly shade: GPUComputePipeline;
  private readonly uniforms: GPUBuffer;
  private readonly grid: GPUBuffer;
  private readonly kept: GPUBuffer;
  private readonly spread: GPUBuffer;
  private readonly stride: number;
  private bindGroups = new WeakMap<TileTextures, GPUBindGroup>();
  private readonly data = new ArrayBuffer(TILE_BYTES);
  private readonly f32 = new Float32Array(this.data);
  private readonly u32 = new Uint32Array(this.data);
  private readonly offsets = [0, 0, 0];
  private next = 0;
  private readonly shapes: GPUBuffer;
  private readonly shape = new Float32Array(SHAPE_WORDS);
  private readonly shapeStride: number;
  private nextShape = 0;
  /** Made when something is first painted; until then a stub is bound. */
  private paintBuffer: GPUBuffer;
  private paintFloats: Float32Array<ArrayBuffer> | null = null;
  private paintShorts: Int16Array | null = null;
  private readonly paintStride: number;
  private nextPaint = 0;
  private readonly bends: GPUBuffer;
  /** The place in `bends` of each city there. */
  private readonly bent = new Map<City, number>();
  /** Centre and sample spacings of the tile being produced. */
  private readonly centre: [number, number, number] = [0, 0, 0];
  private readonly spacings: [number, number] = [0, 0];

  constructor(device: GPUDevice, readonly body: Body, private readonly features: TileFeatures, private readonly paint: PaintStore, private readonly cities: Pick<CitySites, "ofTile">) {
    this.device = device;
    this.terrain = terrainFor(body);
    const alignment = device.limits.minUniformBufferOffsetAlignment;
    this.stride = Math.ceil(TILE_BYTES / alignment) * alignment;
    this.uniforms = device.createBuffer({
      label: "planet tile uniforms",
      size: this.stride * UNIFORM_SLOTS,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.grid = device.createBuffer({
      label: "planet tile grid",
      size: FINE_GRID * FINE_GRID * POINT_BYTES,
      usage: GPUBufferUsage.STORAGE,
    });
    this.kept = device.createBuffer({ label: "planet tile held terms", size: GRID * GRID * HELD_BYTES, usage: GPUBufferUsage.STORAGE });
    this.spread = device.createBuffer({ label: "planet tile spread terms", size: FINE_GRID * ROWS * HELD_BYTES, usage: GPUBufferUsage.STORAGE });
    this.bends = device.createBuffer({ label: "planet tile cities", size: BENDS * SIDE * SIDE * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const storageAlignment = device.limits.minStorageBufferOffsetAlignment;
    this.shapeStride = Math.ceil((SHAPE_WORDS * 4) / storageAlignment) * storageAlignment;
    this.paintStride = Math.ceil(PAINT_GRID_BYTES / storageAlignment) * storageAlignment;
    this.paintBuffer = device.createBuffer({ label: "planet tile paint", size: 16, usage: GPUBufferUsage.STORAGE });
    this.shapes = device.createBuffer({
      label: "planet tile features",
      size: this.shapeStride * SHAPE_SLOTS,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const storage = (binding: number, format: GPUTextureFormat): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: GPUShaderStage.COMPUTE,
      storageTexture: { access: "write-only", format, viewDimension: "2d-array" },
    });
    this.layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform", hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        storage(2, "rg32float"),
        storage(3, "rgba8unorm"),
        storage(4, "rgba8snorm"),
        storage(5, "rgba8unorm"),
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage", hasDynamicOffset: true } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage", hasDynamicOffset: true } },
        { binding: 8, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 9, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 10, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
      ],
    });
    const module = device.createShaderModule({ label: "planet terrain", code: terrainCode(body) });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    this.heights = device.createComputePipeline({ layout, compute: { module, entryPoint: "heights" } });
    this.smoothing = device.createComputePipeline({ layout, compute: { module, entryPoint: "smoothing" } });
    this.mesh = device.createComputePipeline({ layout, compute: { module, entryPoint: "mesh" } });
    this.spreading = device.createComputePipeline({ layout, compute: { module, entryPoint: "spreading" } });
    this.detail = device.createComputePipeline({ layout, compute: { module, entryPoint: "detail", constants: { FROM_VERTICES: 1 } } });
    this.shade = device.createComputePipeline({ layout, compute: { module, entryPoint: "shade" } });
  }

  /** For src/relief: the shader that fills its height windows. */
  get reliefCode(): string {
    return `${terrainCode(this.body)}\n${reliefShader}`;
  }

  /** Memory the painted tiles' samples take on the GPU. */
  get gpuBytes(): number {
    return this.paintBuffer.size;
  }

  produce(encoder: GPUCommandEncoder, tile: TileId, slot: number, out: TileTextures): void {
    this.writeTile(tile, slot);
    this.writePaint(tile);
    this.offsets[0] = this.next * this.stride;
    this.next = (this.next + 1) % UNIFORM_SLOTS;
    this.device.queue.writeBuffer(this.uniforms, this.offsets[0], this.data);

    // The grid reaches four quads beyond the tile; 1.5 covers the diagonal.
    let words = this.features.clip(this.centre, this.spacings[0] * (TILE_QUADS / 2 + 4) * 1.5, this.spacings, this.shape);
    const bare = words === 0;
    if (bare) {
      this.shape.fill(0, 0, 4);
      words = 4;
    }
    this.offsets[1] = this.nextShape * this.shapeStride;
    this.nextShape = (this.nextShape + 1) % SHAPE_SLOTS;
    this.device.queue.writeBuffer(this.shapes, this.offsets[1], this.shape, 0, words);

    const pass = encoder.beginComputePass();
    pass.setBindGroup(0, this.bindGroup(out), this.offsets);
    dispatch(pass, this.heights, GRID);
    if (!bare) dispatch(pass, this.smoothing, GRID);
    dispatch(pass, this.mesh, TILE_TEXELS);
    dispatch(pass, this.spreading, FINE_GRID, ROWS);
    dispatch(pass, this.detail, FINE_GRID);
    dispatch(pass, this.shade, TILE_FINE_TEXELS);
    pass.end();
  }

  private bindGroup(out: TileTextures): GPUBindGroup {
    let group = this.bindGroups.get(out);
    if (!group) {
      group = this.device.createBindGroup({
        layout: this.layout,
        entries: [
          { binding: 0, resource: { buffer: this.uniforms, size: TILE_BYTES } },
          { binding: 1, resource: { buffer: this.grid } },
          { binding: 2, resource: out.height.createView({ dimension: "2d-array" }) },
          { binding: 3, resource: out.albedo.createView({ dimension: "2d-array" }) },
          { binding: 4, resource: out.normal.createView({ dimension: "2d-array" }) },
          { binding: 5, resource: out.cover.createView({ dimension: "2d-array" }) },
          { binding: 6, resource: { buffer: this.shapes, size: SHAPE_WORDS * 4 } },
          { binding: 7, resource: { buffer: this.paintBuffer, size: this.paintFloats ? PAINT_GRID_BYTES : 16 } },
          { binding: 8, resource: { buffer: this.kept } },
          { binding: 9, resource: { buffer: this.spread } },
          { binding: 10, resource: { buffer: this.bends } },
        ],
      });
      this.bindGroups.set(out, group);
    }
    return group;
  }

  /** Uploads the tile's painted samples, if anything painted reaches it. */
  private writePaint(tile: TileId): void {
    this.offsets[2] = 0;
    this.u32[18] = 0;
    // The grid reaches four quads beyond the tile; 1.5 covers the diagonal.
    const angle = (this.spacings[0] * (TILE_QUADS / 2 + 4) * 1.5) / this.body.radius;
    const k = 1 / this.body.radius;
    if (!this.paint.touches([this.centre[0] * k, this.centre[1] * k, this.centre[2] * k], angle)) return;
    if (!this.paintFloats) {
      const data = new ArrayBuffer(PAINT_GRID_BYTES);
      this.paintFloats = new Float32Array(data);
      this.paintShorts = new Int16Array(data);
      this.paintBuffer = this.device.createBuffer({
        label: "planet tile paint",
        size: this.paintStride * PAINT_SLOTS,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.bindGroups = new WeakMap();
    }
    fillPaintGrid(this.body.radius, this.paint, tile, this.paintFloats, this.paintShorts!);
    this.offsets[2] = this.nextPaint * this.paintStride;
    this.nextPaint = (this.nextPaint + 1) % PAINT_SLOTS;
    this.device.queue.writeBuffer(this.paintBuffer, this.offsets[2], this.paintFloats);
    this.u32[18] = 1;
  }

  /**
   * `struct Tile` for a square of the plane touching the sphere at the unit
   * direction `centre`, with unit axes `u` and `v` and quads of `spacing` metres,
   * unpainted. Valid until the next call.
   */
  frameData(centre: Vec3, u: Vec3, v: Vec3, spacing: number): ArrayBuffer {
    writeFrame(this.data, this.terrain, this.body.radius, centre[0], centre[1], centre[2], u, v, spacing / this.body.radius, spacing);
    this.f32[16] = spacing;
    this.u32[17] = 0;
    this.u32[18] = 0;
    this.f32[CITY_AT + 8] = 0;
    return this.data;
  }

  private writeTile(tile: TileId, slot: number): void {
    const axis = FACE_AXIS[tile.face], u = FACE_U[tile.face], v = FACE_V[tile.face];
    const size = 2 / 2 ** tile.level;
    const uc = -1 + (tile.x + 0.5) * size, vc = -1 + (tile.y + 0.5) * size;
    const cx = axis[0] + uc * u[0] + vc * v[0];
    const cy = axis[1] + uc * u[1] + vc * v[1];
    const cz = axis[2] + uc * u[2] + vc * v[2];
    const spacing = (2 * this.body.radius) / 2 ** tile.level / TILE_QUADS;
    writeFrame(this.data, this.terrain, this.body.radius, cx, cy, cz, u, v, size / TILE_QUADS, spacing);
    const k = this.body.radius / this.f32[3];
    this.f32[16] = tile.level === 0 ? spacing : 2 * spacing;
    this.centre[0] = cx * k; this.centre[1] = cy * k; this.centre[2] = cz * k;
    this.spacings[0] = spacing; this.spacings[1] = this.f32[16];
    this.u32[17] = slot;
    writeDiscTile(this.body, tile, this.data, DISC_OFFSET);
    this.writeCities(this.cities.ofTile(tile.face, tile.level, tile.x, tile.y));
  }

  /** Where the bend of a city begins in `bends`, after uploading it if need be, in place of the one used longest ago. */
  private bendOf(city: City): number {
    let slot = this.bent.get(city);
    if (slot === undefined) {
      slot = this.bent.size;
      if (slot === BENDS) {
        const [oldest] = this.bent.keys();
        slot = this.bent.get(oldest)!;
        this.bent.delete(oldest);
      }
      this.device.queue.writeBuffer(this.bends, slot * SIDE * SIDE * 4, city.bend.points as Int16Array<ArrayBuffer>);
    } else this.bent.delete(city);
    // The last in the map is the one used last.
    this.bent.set(city, slot);
    return slot * SIDE * SIDE;
  }

  /** An array of `struct city_Tile`; `centre` is the tile's. */
  private writeCities(cities: readonly City[]): void {
    const { f32, u32, centre } = this;
    const { radius } = this.body;
    const middle: Vec3 = [centre[0] / radius, centre[1] / radius, centre[2] / radius];
    for (let i = 0; i < MOST; i++) {
      const at = CITY_AT + i * CITY_WORDS;
      const city = cities[i];
      f32[at + 11] = city ? city.outer : 0;
      if (!city) continue;
      const [x, y] = placeIn(city, radius, middle);
      f32.set(city.x, at);
      f32[at + 3] = x;
      f32.set(city.y, at + 4);
      f32[at + 7] = y;
      f32[at + 8] = city.radius;
      u32[at + 9] = city.seed;
      f32[at + 10] = peakOf(city.radius);
      packReach(city.reach, u32, at + 12);
      u32[at + 16] = this.bendOf(city);
      u32[at + 17] = city.bend.side;
      f32[at + 18] = city.bend.spacing;
    }
  }
}

const warp = new Float64Array(3);

/** The part of `struct Tile` that depends on where it lies: (cx, cy, cz) is the centre, `quad` in the same units. */
function writeFrame(data: ArrayBuffer, { octaves, sea }: Terrain, radius: number, cx: number, cy: number, cz: number, u: Vec3, v: Vec3, quad: number, spacing: number): void {
  const f32 = new Float32Array(data), i32 = new Int32Array(data), u32 = new Uint32Array(data);
  const length = Math.hypot(cx, cy, cz);
  const k = radius / length;
  const px = cx * k, py = cy * k, pz = cz * k;
  warpAt(octaves, px, py, pz, warp);
  // The shader subtracts this as f32, so the lattice centres must use the same value.
  for (let c = 0; c < 3; c++) warp[c] = Math.fround(warp[c]);

  f32[0] = cx; f32[1] = cy; f32[2] = cz; f32[3] = length;
  f32[4] = u[0]; f32[5] = u[1]; f32[6] = u[2]; f32[7] = quad;
  f32[8] = v[0]; f32[9] = v[1]; f32[10] = v[2]; f32[11] = sea;
  f32[12] = warp[0]; f32[13] = warp[1]; f32[14] = warp[2]; f32[15] = spacing;

  for (let i = 0; i < OCTAVE_COUNT; i++) {
    const o = octaves[i];
    const warped = i >= WARP_OCTAVES && i < OCTAVE_COUNT - CLIMATE_COUNT;
    const inv = 1 / o.wavelength;
    const x = (warped ? px + warp[0] : px) * inv + o.shift[0];
    const y = (warped ? py + warp[1] : py) * inv + o.shift[1];
    const z = (warped ? pz + warp[2] : pz) * inv + o.shift[2];
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const at = HEADER_WORDS + i * OCTAVE_WORDS;
    i32[at] = ix; i32[at + 1] = iy; i32[at + 2] = iz;
    u32[at + 3] = o.seed;
    f32[at + 4] = x - ix; f32[at + 5] = y - iy; f32[at + 6] = z - iz;
    f32[at + 7] = o.wavelength;
  }
}

/** `frameData` without a producer, whose buffers it would not need: a tile of any body. */
export function frameTile(body: Body, centre: Vec3, u: Vec3, v: Vec3, spacing: number): ArrayBuffer {
  const data = new ArrayBuffer(TILE_BYTES);
  writeFrame(data, terrainFor(body), body.radius, centre[0], centre[1], centre[2], u, v, spacing / body.radius, spacing);
  new Float32Array(data)[16] = spacing;
  return data;
}
