import {
  FACE_AXIS, FACE_U, FACE_V, TILE_FINE_TEXELS, TILE_QUADS, TILE_SPLIT, TILE_TEXELS,
  type TileId, type TileProducer, type TileTextures, type Vec3,
} from "../contracts.ts";
import { bodyWgsl } from "../bodies/body.ts";
import type { PaintStore } from "../paint/store.ts";
import { bareCode, tileBytes, type Land } from "./bare.ts";
import shader from "./bare-producer.wgsl" with { type: "text" };
import { fillPaintGrid, PAINT_GRID_BYTES } from "./paint-grid.ts";

/** Tiles that may be recorded before the queue is submitted. */
const SLOTS = 16;
/** Vertices per side of the grid. */
const GRID = TILE_TEXELS + 4;
/** Samples per side of the detail grid: its texels and a ring for the normals. */
const FINE_GRID = TILE_FINE_TEXELS + 2;
/** Bytes of `Vertex` in bare-producer.wgsl. */
const VERTEX_BYTES = 64;
/** Bytes of `Sample` there. */
const SAMPLE_BYTES = 32;

/** Runs a pipeline of 8 x 8 workgroups over `side` x `side` invocations. */
function dispatch(pass: GPUComputePassEncoder, pipeline: GPUComputePipeline, side: number): void {
  pass.setPipeline(pipeline);
  pass.dispatchWorkgroups(Math.ceil(side / 8), Math.ceil(side / 8));
}

/** PlanetProducer's counterpart for a world without a sea or life. */
export class BareProducer implements TileProducer {
  /** For src/relief. */
  readonly frameBytes: number;
  readonly reliefCode: string;
  private readonly layout: GPUBindGroupLayout;
  private readonly vertices: GPUComputePipeline;
  private readonly mesh: GPUComputePipeline;
  private readonly detail: GPUComputePipeline;
  private readonly shade: GPUComputePipeline;
  private readonly uniforms: GPUBuffer;
  private readonly grid: GPUBuffer;
  private readonly fine: GPUBuffer;
  private readonly stride: number;
  private bindGroups = new WeakMap<TileTextures, GPUBindGroup>();
  private readonly data: ArrayBuffer;
  private readonly f32: Float32Array;
  private readonly u32: Uint32Array;
  private readonly offsets = [0, 0];
  private next = 0;
  /** Made when something is first painted; until then a stub is bound. */
  private paintBuffer: GPUBuffer;
  private paintFloats: Float32Array<ArrayBuffer> | null = null;
  private paintShorts: Int16Array | null = null;
  private readonly paintStride: number;
  private nextPaint = 0;

  constructor(private readonly device: GPUDevice, private readonly land: Land, private readonly paint: PaintStore) {
    const bytes = this.frameBytes = tileBytes(land);
    this.data = new ArrayBuffer(bytes);
    this.f32 = new Float32Array(this.data);
    this.u32 = new Uint32Array(this.data);
    this.stride = Math.ceil(bytes / device.limits.minUniformBufferOffsetAlignment) * device.limits.minUniformBufferOffsetAlignment;
    this.paintStride = Math.ceil(PAINT_GRID_BYTES / device.limits.minStorageBufferOffsetAlignment) * device.limits.minStorageBufferOffsetAlignment;
    this.uniforms = device.createBuffer({
      label: "bare tile uniforms",
      size: this.stride * SLOTS,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.grid = device.createBuffer({ label: "bare tile grid", size: GRID * GRID * VERTEX_BYTES, usage: GPUBufferUsage.STORAGE });
    this.fine = device.createBuffer({ label: "bare tile detail", size: FINE_GRID * FINE_GRID * SAMPLE_BYTES, usage: GPUBufferUsage.STORAGE });
    this.paintBuffer = device.createBuffer({ label: "bare tile paint", size: 16, usage: GPUBufferUsage.STORAGE });

    const storage = (binding: number, format: GPUTextureFormat): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: GPUShaderStage.COMPUTE,
      storageTexture: { access: "write-only", format, viewDimension: "2d-array" },
    });
    this.layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform", hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        storage(2, "rgba32float"),
        storage(3, "rgba8unorm"),
        storage(4, "rgba8snorm"),
        storage(5, "rgba8unorm"),
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage", hasDynamicOffset: true } },
      ],
    });
    this.reliefCode = [
      bodyWgsl(land.body), bareCode(land),
      shader.replace("${SPLIT}", String(TILE_SPLIT)).replace("${TEXELS}", String(TILE_FINE_TEXELS)),
    ].join("\n");
    const module = device.createShaderModule({ label: "bare terrain", code: this.reliefCode });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    const pipeline = (entryPoint: string) => device.createComputePipeline({ label: entryPoint, layout, compute: { module, entryPoint } });
    this.vertices = pipeline("vertex_grid");
    this.mesh = pipeline("mesh");
    this.detail = pipeline("detail");
    this.shade = pipeline("shade");
  }

  /** Memory the painted tiles' samples take on the GPU. */
  get gpuBytes(): number {
    return this.paintBuffer.size;
  }

  produce(encoder: GPUCommandEncoder, tile: TileId, slot: number, out: TileTextures): void {
    const axis = FACE_AXIS[tile.face], u = FACE_U[tile.face], v = FACE_V[tile.face];
    const size = 2 / 2 ** tile.level;
    const uc = -1 + (tile.x + 0.5) * size, vc = -1 + (tile.y + 0.5) * size;
    const x = axis[0] + uc * u[0] + vc * v[0];
    const y = axis[1] + uc * u[1] + vc * v[1];
    const z = axis[2] + uc * u[2] + vc * v[2];
    const length = Math.hypot(x, y, z);
    const centre: Vec3 = [x / length, y / length, z / length];
    const spacing = (2 * this.land.body.radius) / 2 ** tile.level / TILE_QUADS;
    this.writeSquare(centre, u, v, size / TILE_QUADS, length, spacing);
    this.f32[13] = tile.level === 0 ? spacing : 2 * spacing;
    this.u32[14] = slot;
    // The grid reaches four quads beyond the tile; 1.5 covers the diagonal.
    this.writePaint(tile, centre, (spacing * (TILE_QUADS / 2 + 4) * 1.5) / this.land.body.radius);
    this.offsets[0] = this.next * this.stride;
    this.next = (this.next + 1) % SLOTS;
    this.device.queue.writeBuffer(this.uniforms, this.offsets[0], this.data);

    const pass = encoder.beginComputePass();
    pass.setBindGroup(0, this.bindGroup(out), this.offsets);
    dispatch(pass, this.vertices, GRID);
    dispatch(pass, this.mesh, TILE_TEXELS);
    dispatch(pass, this.detail, FINE_GRID);
    dispatch(pass, this.shade, TILE_FINE_TEXELS);
    pass.end();
  }

  /**
   * `bare_Tile` for a square of the plane touching the sphere at the unit
   * direction `centre`, with unit axes `u` and `v` and samples `spacing` metres
   * apart, unpainted. Valid until the next call.
   */
  frameData(centre: Vec3, u: Vec3, v: Vec3, spacing: number): ArrayBuffer {
    this.writeSquare(centre, u, v, spacing / this.land.body.radius, 1, spacing);
    return this.data;
  }

  /** `quad` is in cube-face units, of which `length` reach the unit direction `centre`. */
  private writeSquare(centre: Vec3, u: Vec3, v: Vec3, quad: number, length: number, spacing: number): void {
    this.land.writeTile(centre, this.data);
    this.f32.set([u[0], u[1], u[2], quad, v[0], v[1], v[2], length, spacing, spacing], 4);
    this.u32[14] = 0;
    this.u32[15] = 0;
  }

  private bindGroup(out: TileTextures): GPUBindGroup {
    let group = this.bindGroups.get(out);
    if (!group) {
      group = this.device.createBindGroup({
        layout: this.layout,
        entries: [
          { binding: 0, resource: { buffer: this.uniforms, size: this.frameBytes } },
          { binding: 1, resource: { buffer: this.grid } },
          { binding: 2, resource: out.height.createView({ dimension: "2d-array" }) },
          { binding: 3, resource: out.albedo.createView({ dimension: "2d-array" }) },
          { binding: 4, resource: out.normal.createView({ dimension: "2d-array" }) },
          { binding: 5, resource: out.cover.createView({ dimension: "2d-array" }) },
          { binding: 6, resource: { buffer: this.fine } },
          { binding: 7, resource: { buffer: this.paintBuffer, size: this.paintFloats ? PAINT_GRID_BYTES : 16 } },
        ],
      });
      this.bindGroups.set(out, group);
    }
    return group;
  }

  /** Uploads the tile's painted samples, if anything painted reaches it. */
  private writePaint(tile: TileId, centre: Vec3, angle: number): void {
    this.offsets[1] = 0;
    if (!this.paint.touches(centre, angle)) return;
    if (!this.paintFloats) {
      const data = new ArrayBuffer(PAINT_GRID_BYTES);
      this.paintFloats = new Float32Array(data);
      this.paintShorts = new Int16Array(data);
      this.paintBuffer = this.device.createBuffer({
        label: "bare tile paint",
        size: this.paintStride * SLOTS,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.bindGroups = new WeakMap();
    }
    fillPaintGrid(this.land.body.radius, this.paint, tile, this.paintFloats, this.paintShorts!);
    this.offsets[1] = this.nextPaint * this.paintStride;
    this.nextPaint = (this.nextPaint + 1) % SLOTS;
    this.device.queue.writeBuffer(this.paintBuffer, this.offsets[1], this.paintFloats);
    this.u32[15] = 1;
  }
}
