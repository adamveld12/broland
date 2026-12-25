import {
  DEPTH_FORMAT, HDR_FORMAT, MAX_LEVEL, PLANET, TILE_QUADS, TILE_TEXELS,
  type TileId, type TileProducer, type TileTextures, type ViewState,
} from "../contracts.ts";
import { BoundsReader } from "./bounds.ts";
import { SlotCache } from "./cache.ts";
import lambertSource from "./lambert.wgsl" with { type: "text" };
import { Camera, Corners, MAX_SPLIT, MIN_SPLIT, tileKey, tileSize } from "./quadtree.ts";
import terrainSource from "./terrain.wgsl" with { type: "text" };

/** A Lambert shade_surface() for running the terrain without a sky. */
export const LAMBERT_WGSL: string = lambertSource;

const SLOTS = 512;
const TILES_PER_FRAME = 8;
const ROOTS = 6;
/** Vertices per side of the grid including the skirt ring. */
const GRID = TILE_QUADS + 3;
const INDEX_COUNT = (GRID - 1) * (GRID - 1) * 6;
/** Words per instance; matches `Tile` in terrain.wgsl. */
const INSTANCE = 40;
const MAX_REQUESTS = SLOTS * 4;

const FRAME_WGSL = `struct Frame {
  viewProj: mat4x4f,
  invViewProj: mat4x4f,
  camUp: vec3f,
  camRadius: f32,
  sunDir: vec3f,
  sunAngularRadius: f32,
  viewport: vec2f,
  time: f32,
  camAltitude: f32,
}
@group(0) @binding(0) var<uniform> frame: Frame;
`;

export interface TerrainOptions {
  /** Layout of bindings that `lightingWgsl` declares in group 2. */
  lightingLayout?: GPUBindGroupLayout;
  lightingBindGroup?: GPUBindGroup;
}

/** How far a tile's detail may leave its parent's height range. */
function heightPad(level: number): number {
  return Math.min(tileSize(level) / 8, 2_000);
}

export class Terrain {
  readonly textures: TileTextures;
  readonly stats = { tilesDrawn: 0, tilesCached: 0, tilesPending: 0, gpuBytes: 0 };

  private readonly pipeline: GPURenderPipeline;
  private readonly bindGroup: GPUBindGroup;
  private lightingBindGroup: GPUBindGroup | undefined;
  private readonly indices: GPUBuffer;
  private readonly instances: GPUBuffer;
  private readonly instanceData = new ArrayBuffer(SLOTS * INSTANCE * 4);
  private readonly floats = new Float32Array(this.instanceData);
  private readonly uints = new Uint32Array(this.instanceData);

  private readonly cache = new SlotCache(SLOTS);
  /** Min and max height per slot; inherited from the parent until read back. */
  private readonly heights = new Float32Array(SLOTS * 2);
  private readonly bounds: BoundsReader;
  private readonly camera = new Camera();
  private readonly corners = new Corners();
  private frame = 0;
  private drawn = 0;

  private requestCount = 0;
  private readonly requestFace = new Uint8Array(MAX_REQUESTS);
  private readonly requestLevel = new Uint8Array(MAX_REQUESTS);
  private readonly requestX = new Uint32Array(MAX_REQUESTS);
  private readonly requestY = new Uint32Array(MAX_REQUESTS);
  private readonly requestParent = new Uint16Array(MAX_REQUESTS);
  private readonly requestDistance = new Float64Array(MAX_REQUESTS);
  private readonly producedSlots = new Uint32Array(TILES_PER_FRAME);
  private readonly producedKeys = new Float64Array(TILES_PER_FRAME);
  private produced = 0;
  private readonly fixedBytes: number;

  constructor(
    private readonly device: GPUDevice,
    private readonly producer: TileProducer,
    frameLayout: GPUBindGroupLayout,
    lightingWgsl: string,
    options: TerrainOptions = {},
  ) {
    const texture = (format: GPUTextureFormat) => device.createTexture({
      size: [TILE_TEXELS, TILE_TEXELS, SLOTS],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING |
        GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
    });
    this.textures = { height: texture("rg32float"), albedo: texture("rgba8unorm"), normal: texture("rgba8snorm") };
    const view = (t: GPUTexture) => t.createView({ dimension: "2d-array" });

    const code = terrainSource
      .replace("${RADIUS}", `${PLANET.radius}.0`)
      .replace("${QUADS}", `${TILE_QUADS}u`)
      .replace("${TEXELS}", String(TILE_TEXELS));
    const module = device.createShaderModule({ code: `${FRAME_WGSL}\n${lightingWgsl}\n${code}` });

    const V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
    const layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: V, buffer: { type: "read-only-storage" } },
        { binding: 1, visibility: V, texture: { sampleType: "unfilterable-float", viewDimension: "2d-array" } },
        { binding: 2, visibility: F, texture: { viewDimension: "2d-array" } },
        { binding: 3, visibility: F, texture: { viewDimension: "2d-array" } },
        { binding: 4, visibility: F, sampler: {} },
      ],
    });
    const groups = [frameLayout, layout];
    if (options.lightingLayout) groups.push(options.lightingLayout);
    this.lightingBindGroup = options.lightingBindGroup;
    this.pipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: groups }),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: "triangle-list", cullMode: "back", frontFace: "ccw" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
    });

    this.instances = device.createBuffer({
      size: this.instanceData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.bindGroup = device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: this.instances } },
        { binding: 1, resource: view(this.textures.height) },
        { binding: 2, resource: view(this.textures.albedo) },
        { binding: 3, resource: view(this.textures.normal) },
        { binding: 4, resource: device.createSampler({ magFilter: "linear", minFilter: "linear" }) },
      ],
    });

    this.indices = device.createBuffer({ size: INDEX_COUNT * 2, usage: GPUBufferUsage.INDEX, mappedAtCreation: true });
    const index = new Uint16Array(this.indices.getMappedRange());
    let n = 0;
    for (let y = 0; y < GRID - 1; y++) {
      for (let x = 0; x < GRID - 1; x++) {
        const a = y * GRID + x, b = a + 1, c = a + GRID, d = c + 1;
        index[n++] = a; index[n++] = b; index[n++] = c;
        index[n++] = b; index[n++] = d; index[n++] = c;
      }
    }
    this.indices.unmap();

    this.bounds = new BoundsReader(device, view(this.textures.height), TILES_PER_FRAME, (slot, key, min, max) => {
      if (this.cache.keyOf(slot) !== key) return;
      this.heights[2 * slot] = min;
      this.heights[2 * slot + 1] = max;
    });
    this.fixedBytes = TILE_TEXELS * TILE_TEXELS * SLOTS * (8 + 4 + 4) + this.instances.size + this.indices.size;
  }

  setLightingBindGroup(bindGroup: GPUBindGroup): void {
    this.lightingBindGroup = bindGroup;
  }

  /**
   * Selects the tiles to draw and records generation of missing ones. The
   * encoder must be submitted before the next update. `aspect` only widens or
   * narrows frustum culling, so it must not be below the real width / height.
   */
  update(view: ViewState, _viewportHeight: number, encoder: GPUCommandEncoder, aspect = 2.4): void {
    this.bounds.collect();
    this.frame++;
    this.drawn = 0;
    this.requestCount = 0;
    this.produced = 0;
    this.camera.set(view, aspect);

    if (this.cache.get(tileKey(0, 0, 0, 0)) < 0) {
      for (let face = 0; face < ROOTS; face++) this.produce(encoder, face, 0, 0, 0, -1);
    }
    for (let face = 0; face < ROOTS; face++) {
      const slot = this.cache.get(tileKey(face, 0, 0, 0));
      this.visit(face, 0, 0, 0, slot, slot);
    }
    // Demand above capacity would leave the finest tiles, the ones underfoot, missing.
    const demand = this.cache.used + this.requestCount;
    if (demand > SLOTS - 24) this.camera.split = Math.max(MIN_SPLIT, this.camera.split * 0.98);
    else if (demand < SLOTS - 112) this.camera.split = Math.min(MAX_SPLIT, this.camera.split * 1.005);
    const pending = this.generate(encoder);
    this.bounds.record(encoder, this.producedSlots, this.producedKeys, this.produced);

    if (this.drawn > 0) this.device.queue.writeBuffer(this.instances, 0, this.instanceData, 0, this.drawn * INSTANCE * 4);
    this.stats.tilesDrawn = this.drawn;
    this.stats.tilesCached = this.cache.size;
    this.stats.tilesPending = pending;
    this.stats.gpuBytes = this.fixedBytes + this.bounds.gpuBytes;
  }

  /** The caller binds the Frame uniform to group 0 first. */
  draw(pass: GPURenderPassEncoder): void {
    if (this.drawn === 0) return;
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(1, this.bindGroup);
    if (this.lightingBindGroup) pass.setBindGroup(2, this.lightingBindGroup);
    pass.setIndexBuffer(this.indices, "uint16");
    pass.drawIndexed(INDEX_COUNT, this.drawn);
  }

  private visit(face: number, level: number, x: number, y: number, slot: number, parentSlot: number): void {
    this.corners.set(face, level, x, y);
    const dirs = this.corners.dirs[level];
    const chord2 = this.camera.nearestChord2(dirs);
    if (!this.camera.visible(dirs, chord2, this.heights[2 * slot], this.heights[2 * slot + 1])) return;
    this.cache.touch(slot, this.frame);

    if (level < MAX_LEVEL) {
      const distance = this.camera.distance(chord2);
      if (distance < this.camera.splitDistance(level) && this.childrenReady(face, level, x, y, slot, distance)) {
        for (let child = 0; child < 4; child++) {
          const cx = 2 * x + (child & 1), cy = 2 * y + (child >> 1);
          const childSlot = this.cache.get(tileKey(face, level + 1, cx, cy));
          if (childSlot >= 0) this.visit(face, level + 1, cx, cy, childSlot, slot);
        }
        return;
      }
    }
    // Recursing into the children left this level's corner scratch intact.
    this.emit(level, x, y, slot, parentSlot);
  }

  /**
   * True when every child that could be seen is resident; requests the others.
   * Children out of view are not generated: they would nearly double the cache demand.
   */
  private childrenReady(face: number, level: number, x: number, y: number, slot: number, distance: number): boolean {
    const pad = heightPad(level + 1);
    const lo = this.heights[2 * slot] - pad, hi = this.heights[2 * slot + 1] + pad;
    let ready = true;
    for (let child = 0; child < 4; child++) {
      const cx = 2 * x + (child & 1), cy = 2 * y + (child >> 1);
      if (this.cache.get(tileKey(face, level + 1, cx, cy)) >= 0) continue;
      this.corners.set(face, level + 1, cx, cy);
      const dirs = this.corners.dirs[level + 1];
      if (!this.camera.visible(dirs, this.camera.nearestChord2(dirs), lo, hi)) continue;
      ready = false;
      if (this.requestCount === MAX_REQUESTS) continue;
      const r = this.requestCount++;
      this.requestFace[r] = face;
      this.requestLevel[r] = level + 1;
      this.requestX[r] = cx;
      this.requestY[r] = cy;
      this.requestParent[r] = slot;
      this.requestDistance[r] = distance;
    }
    // Keep the siblings that did arrive until the rest catch up.
    if (!ready) {
      for (let child = 0; child < 4; child++) {
        const childSlot = this.cache.get(tileKey(face, level + 1, 2 * x + (child & 1), 2 * y + (child >> 1)));
        if (childSlot >= 0) this.cache.touch(childSlot, this.frame);
      }
    }
    return ready;
  }

  private emit(level: number, x: number, y: number, slot: number, parentSlot: number): void {
    // Cannot exceed SLOTS: each drawn tile holds its own slot, touched this frame.
    const o = this.drawn++ * INSTANCE;
    const f = this.floats;
    const dirs = this.corners.dirs[level];
    const norms = this.corners.norms[level];
    const { x: px, y: py, z: pz, ground } = this.camera;
    for (let c = 0; c < 4; c++) {
      const dx = dirs[3 * c], dy = dirs[3 * c + 1], dz = dirs[3 * c + 2];
      f[o + 4 * c] = dx * PLANET.radius - px;
      f[o + 4 * c + 1] = dy * PLANET.radius - py;
      f[o + 4 * c + 2] = dz * PLANET.radius - pz;
      f[o + 4 * c + 3] = norms[c];
      f[o + 16 + 4 * c] = dx;
      f[o + 17 + 4 * c] = dy;
      f[o + 18 + 4 * c] = dz;
    }
    f[o + 32] = this.camera.morphStart(level);
    f[o + 33] = this.camera.morphEnd(level);
    f[o + 34] = Math.min(tileSize(level) * 0.05, 5_000);
    f[o + 35] = ground;
    this.uints[o + 36] = slot;
    this.uints[o + 37] = parentSlot;
    // A root has no parent and never morphs; quadrant is unused there.
    this.uints[o + 38] = x & 1;
    this.uints[o + 39] = y & 1;
  }

  /** Produces the coarsest, then nearest, requests; returns how many remain. */
  private generate(encoder: GPUCommandEncoder): number {
    let pending = this.requestCount;
    while (this.produced < TILES_PER_FRAME) {
      let best = -1;
      for (let r = 0; r < this.requestCount; r++) {
        if (this.requestLevel[r] === 0) continue;
        if (best < 0 || this.requestLevel[r] < this.requestLevel[best] ||
          (this.requestLevel[r] === this.requestLevel[best] && this.requestDistance[r] < this.requestDistance[best])) best = r;
      }
      if (best < 0) break;
      if (!this.produce(encoder, this.requestFace[best], this.requestLevel[best], this.requestX[best], this.requestY[best], this.requestParent[best])) break;
      this.requestLevel[best] = 0;
      pending--;
    }
    return pending;
  }

  private produce(encoder: GPUCommandEncoder, face: number, level: number, x: number, y: number, parentSlot: number): boolean {
    const key = tileKey(face, level, x, y);
    const slot = this.cache.insert(key, this.frame, level === 0);
    if (slot < 0) return false;
    const h = this.heights;
    if (parentSlot < 0) {
      h[2 * slot] = PLANET.minHeight;
      h[2 * slot + 1] = PLANET.maxHeight;
    } else {
      const pad = heightPad(level);
      h[2 * slot] = Math.max(PLANET.minHeight, h[2 * parentSlot] - pad);
      h[2 * slot + 1] = Math.min(PLANET.maxHeight, h[2 * parentSlot + 1] + pad);
    }
    const tile: TileId = { face: face as TileId["face"], level, x, y };
    this.producer.produce(encoder, tile, slot, this.textures);
    this.producedSlots[this.produced] = slot;
    this.producedKeys[this.produced] = key;
    this.produced++;
    return true;
  }
}
