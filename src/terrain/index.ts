import {
  DEPTH_FORMAT, FACE_AXIS, FACE_U, FACE_V, HDR_FORMAT, MAX_LEVEL, PLANET, TILE_QUADS, TILE_TEXELS,
  type OceanSurface, type TileId, type TileProducer, type TileTextures, type Vec3, type ViewState,
} from "../contracts.ts";
import { FOREST_WGSL } from "../forest/index.ts";
import { THINNEST } from "../vector/shape.ts";
import { BoundsReader } from "./bounds.ts";
import { SlotCache } from "./cache.ts";
import lambertSource from "./lambert.wgsl" with { type: "text" };
import { Camera, Corners, MAX_SPLIT, MIN_SPLIT, tileKey, tileSize } from "./quadtree.ts";
import stillSource from "./still.wgsl" with { type: "text" };
import terrainSource from "./terrain.wgsl" with { type: "text" };
import wavesSource from "./waves.wgsl" with { type: "text" };

/** Lambert shade_surface() and shade_water() for running the terrain without a sky. */
export const LAMBERT_WGSL: string = lambertSource;

const SLOTS = 512;
const TILES_PER_FRAME = 8;
/** Of those, how many outdated tiles may take while missing ones wait. */
const STALE_PER_FRAME = 5;
const ROOTS = 6;
/** Vertices per side of the grid including the skirt ring. */
const GRID = TILE_QUADS + 3;
const INDEX_COUNT = (GRID - 1) * (GRID - 1) * 6;
/** Words per instance; matches `Tile` in terrain.wgsl. */
const INSTANCE = 40;
/** A split adds at most four instances; the slack covers the splits already under way. */
const MAX_INSTANCES = SLOTS + 64;
/** Frames a late tile takes to grow out of its parent: 0.25 s at 60 fps. */
const FADE_FRAMES = 15;
/** Marks a child drawn from its parent's data while its own is missing. */
const STAND_IN = 2;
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
  /**
   * Waves, in group 3. `lightingWgsl` must then define shade_water() and
   * `lightingLayout` be given.
   */
  ocean?: OceanSurface;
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
  private readonly ocean: OceanSurface | undefined;
  private readonly indices: GPUBuffer;
  private readonly instances: GPUBuffer;
  private readonly instanceData = new ArrayBuffer(MAX_INSTANCES * INSTANCE * 4);
  /** Integer metres of the camera position, then the remainder, for ground-fixed detail. */
  private readonly detailData = new ArrayBuffer(32);
  private readonly detailCell = new Int32Array(this.detailData, 0, 4);
  private readonly detailFraction = new Float32Array(this.detailData, 16, 4);
  private readonly detail: GPUBuffer;
  /** Frame each slot was first in view; fades count from it. */
  private readonly born = new Float64Array(SLOTS);
  /** Address of the tile in each slot. */
  private readonly tiles: TileId[] = new Array(SLOTS);
  /** Frame a resident tile's features changed, -1 when it is current. */
  private readonly staleSince = new Float64Array(SLOTS).fill(-1);
  /** Outdated tiles in view this frame, which keep their old content until redone. */
  private readonly stale: number[] = [];
  /** Fades are off until the first view has loaded. */
  private loaded = false;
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
    this.textures = {
      height: texture("rg32float"), albedo: texture("rgba8unorm"), normal: texture("rgba8snorm"),
      cover: texture("rgba8unorm"),
    };
    const view = (t: GPUTexture) => t.createView({ dimension: "2d-array" });

    const code = terrainSource
      .replace("${RADIUS}", `${PLANET.radius}.0`)
      .replace("${QUADS}", `${TILE_QUADS}u`)
      .replace("${TEXELS}", String(TILE_TEXELS));
    this.ocean = options.ocean;
    const water = this.ocean ? `${this.ocean.wgsl}\n${wavesSource}` : stillSource;
    const module = device.createShaderModule({ code: `${FRAME_WGSL}\n${lightingWgsl}\n${water}\n${FOREST_WGSL}\n${code}` });

    const V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
    const layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: V, buffer: { type: "read-only-storage" } },
        { binding: 1, visibility: V, texture: { sampleType: "unfilterable-float", viewDimension: "2d-array" } },
        { binding: 2, visibility: F, texture: { viewDimension: "2d-array" } },
        { binding: 3, visibility: F, texture: { viewDimension: "2d-array" } },
        { binding: 4, visibility: F, sampler: {} },
        { binding: 5, visibility: F, buffer: { type: "uniform" } },
        { binding: 6, visibility: F, texture: { viewDimension: "2d-array" } },
      ],
    });
    const groups = [frameLayout, layout];
    if (options.lightingLayout) groups.push(options.lightingLayout);
    this.lightingBindGroup = options.lightingBindGroup;
    if (this.ocean) groups.push(this.ocean.layout);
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
    this.detail = device.createBuffer({
      size: this.detailData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.bindGroup = device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: this.instances } },
        { binding: 1, resource: view(this.textures.height) },
        { binding: 2, resource: view(this.textures.albedo) },
        { binding: 3, resource: view(this.textures.normal) },
        { binding: 4, resource: device.createSampler({ magFilter: "linear", minFilter: "linear" }) },
        { binding: 5, resource: { buffer: this.detail } },
        { binding: 6, resource: view(this.textures.cover) },
      ],
    });

    // Not mappedAtCreation: WebKit loses index data written that way and skips the draw.
    this.indices = device.createBuffer({ size: INDEX_COUNT * 2, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    const index = new Uint16Array(INDEX_COUNT);
    let n = 0;
    for (let y = 0; y < GRID - 1; y++) {
      for (let x = 0; x < GRID - 1; x++) {
        const a = y * GRID + x, b = a + 1, c = a + GRID, d = c + 1;
        index[n++] = a; index[n++] = b; index[n++] = c;
        index[n++] = b; index[n++] = d; index[n++] = c;
      }
    }
    device.queue.writeBuffer(this.indices, 0, index);

    this.bounds = new BoundsReader(device, view(this.textures.height), TILES_PER_FRAME, (slot, key, min, max) => {
      // A read of an outdated tile would bring back the range that invalidate widened.
      if (this.cache.keyOf(slot) !== key || this.staleSince[slot] >= 0) return;
      this.heights[2 * slot] = min;
      this.heights[2 * slot + 1] = max;
    });
    this.fixedBytes = TILE_TEXELS * TILE_TEXELS * SLOTS * (8 + 4 + 4 + 4) + this.instances.size + this.indices.size + this.detail.size;
  }

  /**
   * Marks the resident tiles that features changed within these regions. Each
   * is regenerated in place when in view, fine to coarse.
   */
  invalidate(regions: readonly { centre: Vec3; radius: number; width: number; reshapes?: boolean }[]): void {
    for (let slot = 0; slot < SLOTS; slot++) {
      if (this.cache.keyOf(slot) < 0) continue;
      const { face, level, x, y } = this.tiles[slot];
      const axis = FACE_AXIS[face], fu = FACE_U[face], fv = FACE_V[face];
      const side = 2 / 2 ** level;
      const u = -1 + (x + 0.5) * side, v = -1 + (y + 0.5) * side;
      const k = 1 / Math.hypot(1, u, v);
      const cx = (axis[0] + u * fu[0] + v * fv[0]) * k;
      const cy = (axis[1] + u * fu[1] + v * fv[1]) * k;
      const cz = (axis[2] + u * fu[2] + v * fv[2]) * k;
      const spacing = tileSize(level) / TILE_QUADS;
      // The same border the producer clips features with.
      const reach = spacing * (TILE_QUADS / 2 + 4) * 1.5;
      for (const r of regions) {
        // Thinner than the tile can show, even as a tint.
        if (r.width < spacing / THINNEST) continue;
        if (Math.hypot(cx - r.centre[0], cy - r.centre[1], cz - r.centre[2]) * PLANET.radius < reach + r.radius) {
          if (this.staleSince[slot] < 0) this.staleSince[slot] = this.frame;
          // Culling must not trust the old height range, or a raised tile is never redone.
          if (r.reshapes) {
            this.heights[2 * slot] = PLANET.minHeight;
            this.heights[2 * slot + 1] = PLANET.maxHeight;
          }
        }
      }
    }
  }

  setLightingBindGroup(bindGroup: GPUBindGroup): void {
    this.lightingBindGroup = bindGroup;
  }

  /**
   * Selects the tiles to draw and records generation of missing ones. The
   * encoder must be submitted before the next update. `aspect` is width / height.
   */
  update(view: ViewState, encoder: GPUCommandEncoder, aspect: number, treeRange: number): void {
    this.detailFraction[3] = treeRange;
    this.bounds.collect();
    this.frame++;
    this.drawn = 0;
    this.requestCount = 0;
    this.produced = 0;
    this.stale.length = 0;
    this.camera.set(view, aspect);
    this.camera.waveHeight = this.ocean?.maxHeight ?? 0;
    for (let c = 0; c < 3; c++) {
      const metres = Math.floor(view.surfacePos[c]);
      this.detailCell[c] = metres;
      this.detailFraction[c] = view.surfacePos[c] - metres;
    }
    this.device.queue.writeBuffer(this.detail, 0, this.detailData);

    if (this.cache.get(tileKey(0, 0, 0, 0)) < 0) {
      for (let face = 0; face < ROOTS; face++) this.produce(encoder, face, 0, 0, 0, -1);
    }
    for (let face = 0; face < ROOTS; face++) {
      const slot = this.cache.get(tileKey(face, 0, 0, 0));
      this.visit(face, 0, 0, 0, slot, slot);
    }
    // Demand above capacity would leave the finest tiles, the ones underfoot, missing.
    const demand = this.cache.used + this.requestCount;
    // Every morph ring moves with the factor, so faster steps than these show as pulsing bands.
    if (demand > SLOTS - 24) this.camera.split = Math.max(MIN_SPLIT, this.camera.split * 0.996);
    else if (demand < SLOTS - 112) this.camera.split = Math.min(MAX_SPLIT, this.camera.split * 1.001);
    if (this.requestCount === 0) this.loaded = true;
    const pending = this.generate(encoder);
    this.bounds.record(encoder, this.producedSlots, this.producedKeys, this.produced);

    if (this.drawn > 0) this.device.queue.writeBuffer(this.instances, 0, this.instanceData, 0, this.drawn * INSTANCE * 4);
    this.stats.tilesDrawn = this.drawn;
    this.stats.tilesCached = this.cache.size;
    this.stats.tilesPending = pending;
    this.stats.gpuBytes = this.fixedBytes + this.bounds.gpuBytes + (this.producer.gpuBytes ?? 0);
  }

  /** The caller binds the Frame uniform to group 0 first. */
  draw(pass: GPURenderPassEncoder): void {
    if (this.drawn === 0) return;
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(1, this.bindGroup);
    if (this.lightingBindGroup) pass.setBindGroup(2, this.lightingBindGroup);
    if (this.ocean) pass.setBindGroup(3, this.ocean.bindGroup);
    pass.setIndexBuffer(this.indices, "uint16");
    pass.drawIndexed(INDEX_COUNT, this.drawn);
  }

  private visit(face: number, level: number, x: number, y: number, slot: number, parentSlot: number): void {
    this.corners.set(face, level, x, y);
    const dirs = this.corners.dirs[level];
    const chord2 = this.camera.nearestChord2(dirs);
    if (!this.camera.visible(dirs, chord2, this.heights[2 * slot], this.heights[2 * slot + 1])) return;
    this.cache.touch(slot, this.frame);
    if (this.staleSince[slot] >= 0) this.stale.push(slot);
    if (this.born[slot] === -1) this.born[slot] = this.loaded ? this.frame : -Infinity;
    const fade = Math.max(0, 1 - (this.frame - this.born[slot]) / FADE_FRAMES);

    if (level < MAX_LEVEL && this.drawn < SLOTS) {
      const distance = this.camera.distance(chord2);
      if (distance < this.camera.splitDistance(level)) {
        const standIns = this.requestChildren(face, level, x, y, slot, distance);
        // A fading tile is not yet the mesh its children start from.
        if (standIns >= 0 && fade === 0) {
          for (let child = 0; child < 4; child++) {
            const cx = 2 * x + (child & 1), cy = 2 * y + (child >> 1);
            const childSlot = this.cache.get(tileKey(face, level + 1, cx, cy));
            if (childSlot >= 0) {
              this.visit(face, level + 1, cx, cy, childSlot, slot);
            } else if (standIns & (1 << child)) {
              this.corners.set(face, level + 1, cx, cy);
              this.emit(level + 1, cx, cy, slot, slot, STAND_IN);
            }
          }
          return;
        }
      }
    }
    // Recursing into the children left this level's corner scratch intact.
    this.emit(level, x, y, slot, parentSlot, fade);
  }

  /**
   * Requests the missing children that could be seen; the others are not
   * generated, as they would nearly double the cache demand. Returns a mask of
   * the requested ones, or -1 when no child is resident and splitting is moot.
   */
  private requestChildren(face: number, level: number, x: number, y: number, slot: number, distance: number): number {
    const pad = heightPad(level + 1);
    const lo = this.heights[2 * slot] - pad, hi = this.heights[2 * slot + 1] + pad;
    let missing = 0;
    let resident = false;
    for (let child = 0; child < 4; child++) {
      const cx = 2 * x + (child & 1), cy = 2 * y + (child >> 1);
      const childSlot = this.cache.get(tileKey(face, level + 1, cx, cy));
      if (childSlot >= 0) {
        // Keep arrivals until the parent can split.
        this.cache.touch(childSlot, this.frame);
        resident = true;
        continue;
      }
      this.corners.set(face, level + 1, cx, cy);
      const dirs = this.corners.dirs[level + 1];
      if (!this.camera.visible(dirs, this.camera.nearestChord2(dirs), lo, hi)) continue;
      missing |= 1 << child;
      if (this.requestCount === MAX_REQUESTS) continue;
      const r = this.requestCount++;
      this.requestFace[r] = face;
      this.requestLevel[r] = level + 1;
      this.requestX[r] = cx;
      this.requestY[r] = cy;
      this.requestParent[r] = slot;
      this.requestDistance[r] = distance;
    }
    return resident ? missing : -1;
  }

  private emit(level: number, x: number, y: number, slot: number, parentSlot: number, fade: number): void {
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
    f[o + 19] = fade;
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
    // Longest outdated first, so continuous editing cannot starve any tile; then
    // fine to coarse, as the finest tiles are the ones under the brush.
    const since = this.staleSince;
    this.stale.sort((a, b) => since[a] - since[b] || this.tiles[b].level - this.tiles[a].level);
    const redo = Math.min(this.stale.length, pending > 0 ? STALE_PER_FRAME : TILES_PER_FRAME);
    for (let i = 0; i < redo; i++) {
      const slot = this.stale[i];
      since[slot] = -1;
      this.record(encoder, this.tiles[slot], slot, this.cache.keyOf(slot));
    }
    pending += this.stale.length - redo;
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
    this.born[slot] = -1;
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
    this.tiles[slot] = tile;
    this.staleSince[slot] = -1;
    this.record(encoder, tile, slot, key);
    return true;
  }

  private record(encoder: GPUCommandEncoder, tile: TileId, slot: number, key: number): void {
    this.producer.produce(encoder, tile, slot, this.textures);
    this.producedSlots[this.produced] = slot;
    this.producedKeys[this.produced] = key;
    this.produced++;
  }
}
