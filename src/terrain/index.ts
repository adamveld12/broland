import { HANDOVER } from "../cities/afar.ts";
import {
  DEPTH_FORMAT, FACE_AXIS, FACE_U, FACE_V, HDR_FORMAT, MAX_LEVEL, TILE_FINE_TEXELS, TILE_QUADS, TILE_SPLIT, TILE_TEXELS,
  type OceanSurface, type TileId, type TileProducer, type TileTextures, type Vec3, type ViewState,
} from "../contracts.ts";
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { FOREST_WGSL } from "../forest/index.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import { Mirror, splitPosition } from "../upload.ts";
import { THINNEST } from "../vector/shape.ts";
import type { ChangedRegion } from "../vector/types.ts";
import { BoundsReader } from "./bounds.ts";
import { SlotCache } from "./cache.ts";
import tracksSource from "../tracks/tracks.wgsl" with { type: "text" };
import { PATCH_SUB, type TrackWindow } from "../tracks/window.ts";
import { createGrain, GRAIN_CELLS, GRAIN_SLOPE } from "./grain.ts";
import { Camera, Corners, MAX_SPLIT, MIN_SPLIT, tileKey, tileSize } from "./quadtree.ts";
import terrainSource from "./terrain.wgsl" with { type: "text" };
import settsSource from "../roads/setts.wgsl" with { type: "text" };
import wavesSource from "./waves.wgsl" with { type: "text" };
import { lineIndices, wire, wirePipeline, WIRE_COLOURS } from "../wireframe.ts";

const SLOTS = 512;
/** A tile costs about 0.3 ms of GPU time, most of it its detail samples, plus its tree discs. */
const TILES_PER_FRAME = 6;
/** Of those, how many outdated tiles may take while missing ones wait. */
const STALE_PER_FRAME = 3;
const ROOTS = 6;
/** The first frame produces every root at once. */
const MOST_PRODUCED = Math.max(ROOTS, TILES_PER_FRAME);
/** Vertices per side of the grid including the skirt ring. */
const GRID = TILE_QUADS + 3;
const INDEX_COUNT = (GRID - 1) * (GRID - 1) * 6;
/** Words per record; matches `Tile` in terrain.wgsl. */
const RECORD = 36;
/** Per slot, the record of its tile and of the four children that may stand in for theirs. */
const RECORDS = SLOTS * 5;
/** A split adds at most four instances; the slack covers the splits already under way. */
const MAX_INSTANCES = SLOTS + 64;
/** In a draw entry, the fade of a stand-in; below it, frames of fading left. */
const STAND_IN = 31;
/** Words of `Detail` in terrain.wgsl before its per-level values, four words each. */
const LEVELS_AT = 32;
/** As in terrain.wgsl: the period of the paving's pattern, and the height of its bands of latitude. */
const PAVE_PERIOD = 6224.4;
const PAVE_BAND = 983.04;
/** Frames a late tile takes to grow out of its parent: 0.25 s at 60 fps. */
const FADE_FRAMES = 15;
const MAX_REQUESTS = SLOTS * 4;
/** Tiles no larger than this, metres, are not split. A small world sees further round itself, and would run out of slots. */
const FINEST_TILE = 52;
/** The same where the horizon is a few hundred metres off, which leaves slots for more. */
const FINEST_ON_MOONLET = 13;
/** Tiles a first view takes, about. */
const FIRST_VIEW = 300;
/** A tile whose lowest point is above this, metres, has no water to draw. */
const LAND_ABOVE = 1;

export interface TerrainOptions {
  /** Layout of bindings that `lightingWgsl` declares in group 2. */
  lightingLayout: GPUBindGroupLayout;
  lightingBindGroup: GPUBindGroup;
  /** Waves, in group 3. `lightingWgsl` must define shade_water(). */
  ocean: OceanSurface;
  /** Ruts in the ground around the camera. */
  tracks: TrackWindow;
}

/** How far a tile's detail may leave its parent's height range. */
function heightPad(radius: number, level: number): number {
  return Math.min(tileSize(radius, level) / 8, 2_000);
}

export class Terrain {
  readonly textures: TileTextures;
  readonly stats = {
    tilesDrawn: 0, tilesCached: 0, tilesPending: 0, gpuBytes: 0,
    tileSlots: SLOTS, tilesByLevel: new Uint16Array(MAX_LEVEL + 1),
  };

  private readonly pipeline: GPURenderPipeline;
  /** For tiles that are all land; the same as `pipeline` without a sea. */
  private readonly landPipeline: GPURenderPipeline;
  /** Other pipelines by `wake`, `tracks` and `land`, built once asked for. */
  private readonly variants = new Map<string, GPURenderPipeline | null>();
  private readonly build: (wake: boolean, tracks: number, land: boolean, hide: number) => Promise<GPURenderPipeline>;
  /** Made when first shown, by what stays solid. */
  private readonly wires: GPURenderPipeline[] = [];
  private readonly wirePipelineFor: (hide: number) => GPURenderPipeline;
  private readonly tracks: TrackWindow;
  private readonly patchIndices: GPUBuffer;
  private patchQuads = 0;
  /** Face, level, x and y of each record's tile. */
  private readonly recordTiles = new Int32Array(RECORDS * 4);
  private readonly bindGroup: GPUBindGroup;
  private readonly lightingBindGroup: GPUBindGroup;
  private readonly ocean: OceanSurface;
  private readonly indices: GPUBuffer;
  /** What a tile's geometry needs, written when it is first drawn. */
  private readonly records: GPUBuffer;
  private readonly recordKeys = new Float64Array(RECORDS).fill(-1);
  private readonly recordData = new ArrayBuffer(RECORD * 4);
  private readonly recordInts = new Int32Array(this.recordData);
  private readonly recordFloats = new Float32Array(this.recordData);
  private readonly recordWords = new Uint32Array(this.recordData);
  /** The tiles to draw: record, parent slot and fade. */
  private readonly list: Mirror;
  private readonly listData = new Uint32Array(MAX_INSTANCES);
  /** The camera position, split, and the values that follow it: `Detail` in terrain.wgsl. */
  private readonly detailData = new ArrayBuffer((LEVELS_AT + 4 * (MAX_LEVEL + 1)) * 4);
  private readonly detailCell = new Int32Array(this.detailData);
  private readonly detailFloats = new Float32Array(this.detailData);
  private readonly detailWords = new Uint32Array(this.detailData);
  private readonly detail: Mirror;
  /** Frame each slot was first in view; fades count from it. */
  private readonly born = new Float64Array(SLOTS);
  /** Address of the tile in each slot. */
  private readonly tiles: TileId[] = new Array(SLOTS);
  /** Frame a resident tile's features changed, -1 when it is current. */
  private readonly staleSince = new Float64Array(SLOTS).fill(-1);
  /** Outdated tiles in view this frame, which keep their old content until redone. */
  private readonly stale: number[] = [];
  /** The faces, the one the camera is nearest first. */
  private readonly faces = new Uint8Array([0, 1, 2, 3, 4, 5]);
  /** Fades are off until the first view has loaded. */
  private loaded = false;
  private fading = false;

  private readonly cache = new SlotCache(SLOTS);
  /** Min and max height per slot; inherited from the parent until read back. */
  private readonly heights = new Float32Array(SLOTS * 2);
  private readonly bounds: BoundsReader;
  private readonly camera: Camera;
  /** What tiles are split and morphed from: `camera`, or `held` while the detail is frozen. */
  private lod: Camera;
  private readonly held: Camera;
  private readonly heldAt: [number, number, number] = [0, 0, 0];
  /** The finest level to split to. */
  private depth = MAX_LEVEL;
  /** Frozen, the view asks for a tile the cache has no room for, and will go on doing so. */
  private crowded = false;
  private readonly corners = new Corners();
  private frame = 0;
  private drawn = 0;
  /**
   * Lowest point read back of each slot's tile, -Infinity until the last one
   * produced there has been read: a range inherited from the parent may miss water.
   */
  private readonly lowest = new Float32Array(SLOTS).fill(-Infinity);
  private readonly unread = new Uint16Array(SLOTS);
  /** Where in the draw list each run of all land tiles, or of others, starts; they take turns. */
  private readonly runs = new Uint32Array(MAX_INSTANCES);
  private runCount = 0;
  private firstLand = false;

  private requestCount = 0;
  private readonly requestFace = new Uint8Array(MAX_REQUESTS);
  private readonly requestLevel = new Uint8Array(MAX_REQUESTS);
  private readonly requestX = new Uint32Array(MAX_REQUESTS);
  private readonly requestY = new Uint32Array(MAX_REQUESTS);
  private readonly requestParent = new Uint16Array(MAX_REQUESTS);
  private readonly requestDistance = new Float64Array(MAX_REQUESTS);
  private readonly producedSlots = new Uint32Array(MOST_PRODUCED);
  private readonly producedKeys = new Float64Array(MOST_PRODUCED);
  private produced = 0;
  private readonly fixedBytes: number;
  private readonly finest: number;

  constructor(
    private readonly device: GPUDevice,
    private readonly body: Body,
    private readonly producer: TileProducer,
    frameLayout: GPUBindGroupLayout,
    lightingWgsl: string,
    options: TerrainOptions,
  ) {
    this.camera = this.lod = new Camera(body);
    this.held = new Camera(body);
    this.finest = Math.min(MAX_LEVEL, Math.ceil(Math.log2(tileSize(body.radius, 0) / (body.axes ? FINEST_ON_MOONLET : FINEST_TILE))));
    const texture = (format: GPUTextureFormat, side: number) => device.createTexture({
      size: [side, side, SLOTS],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING |
        GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
    });
    this.textures = {
      height: texture("rg32float", TILE_TEXELS), albedo: texture("rgba8unorm", TILE_FINE_TEXELS),
      normal: texture("rgba8snorm", TILE_FINE_TEXELS), cover: texture("rgba8unorm", TILE_FINE_TEXELS),
    };
    const view = (t: GPUTexture) => t.createView({ dimension: "2d-array" });

    const code = terrainSource
      .replace("${QUADS}", `${TILE_QUADS}u`)
      .replace("${LOOSE}", body.sea ? "1.0" : "0.45")
      .replace("${TEXELS}", String(TILE_FINE_TEXELS))
      .replace("${SPLIT}", String(TILE_SPLIT))
      .replaceAll("${GRAIN_CELLS}", String(GRAIN_CELLS))
      .replace("${GRAIN_SLOPE}", `${GRAIN_SLOPE}.0`)
      .replace("${SUB}", String(PATCH_SUB))
      .replace("${SEA}", String(body.sea))
      .replace("${PAVE_PERIOD}", String(PAVE_PERIOD))
      .replace("${PAVE_BAND}", String(PAVE_BAND))
      .replace("${LIGHTS}", HANDOVER.map((d) => d.toFixed(1)).join(", "))
      .replace("${LEVELS}", String(MAX_LEVEL + 1));
    this.ocean = options.ocean;
    const module = device.createShaderModule({
      code: `${bodyWgsl(body)}${frameShader}\n${lightingWgsl}\n${this.ocean.wgsl}\n${wavesSource}\n${FOREST_WGSL}\n${tracksSource}\n${settsSource}\n${code}`,
    });
    this.tracks = options.tracks;

    const V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
    const layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: V, buffer: { type: "read-only-storage" } },
        { binding: 1, visibility: V, texture: { sampleType: "unfilterable-float", viewDimension: "2d-array" } },
        { binding: 2, visibility: F, texture: { viewDimension: "2d-array" } },
        { binding: 3, visibility: F, texture: { viewDimension: "2d-array" } },
        { binding: 4, visibility: F, sampler: {} },
        { binding: 5, visibility: V | F, buffer: { type: "uniform" } },
        { binding: 6, visibility: F, texture: { viewDimension: "2d-array" } },
        { binding: 7, visibility: V, buffer: { type: "read-only-storage" } },
        { binding: 8, visibility: F, texture: {} },
        { binding: 9, visibility: F, sampler: {} },
        { binding: 10, visibility: V | F, buffer: { type: "uniform" } },
        { binding: 11, visibility: V | F, buffer: { type: "read-only-storage" } },
        { binding: 12, visibility: V, buffer: { type: "read-only-storage" } },
        { binding: 13, visibility: V | F, buffer: { type: "read-only-storage" } },
      ],
    });
    const grain = createGrain(device);
    this.lightingBindGroup = options.lightingBindGroup;
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout, options.lightingLayout, this.ocean.layout] });
    const describe = (wake: boolean, tracks: number, land: boolean, hide = 0): GPURenderPipelineDescriptor => {
      const constants: Record<string, number> = { TRACKS: tracks, LAND: Number(land), HIDE: hide, ...(wake ? { ocean_WAKE: 1 } : {}) };
      // The vertex stage reads no constant of the tracks.
      const vertex: Record<string, number> = wake ? { ocean_WAKE: 1 } : {};
      return {
        layout: pipelineLayout,
        vertex: { module, entryPoint: tracks === 2 ? "vs_patch" : "vs", constants: vertex },
        fragment: { module, entryPoint: "fs", constants, targets: [{ format: HDR_FORMAT }] },
        primitive: { topology: "triangle-list", cullMode: "back", frontFace: "ccw" },
        depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
      };
    };
    this.pipeline = device.createRenderPipeline(describe(false, 0, false));
    this.landPipeline = body.sea ? device.createRenderPipeline(describe(false, 0, true)) : this.pipeline;
    // Built when a hull or a rut first shows, without a stall; a world without either never pays for it.
    this.build = (wake, tracks, land, hide) => device.createRenderPipelineAsync(describe(wake, tracks, land, hide));
    this.wirePipelineFor = (hide) => {
      const [LAND_R, LAND_G, LAND_B] = WIRE_COLOURS.terrain, [WATER_R, WATER_G, WATER_B] = WIRE_COLOURS.water;
      const constants = { HIDE: hide, LAND_R, LAND_G, LAND_B, WATER_R, WATER_G, WATER_B };
      return wirePipeline(device, describe(false, 0, false), "terrain", { module, entryPoint: "fs_wire", constants });
    };

    this.records = device.createBuffer({
      label: "terrain tiles",
      size: RECORDS * RECORD * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.list = new Mirror(device, device.createBuffer({
      label: "terrain draw list",
      size: this.listData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    }));
    this.detail = new Mirror(device, device.createBuffer({
      label: "terrain camera",
      size: this.detailData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }));
    this.bindGroup = device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: this.records } },
        { binding: 1, resource: view(this.textures.height) },
        { binding: 2, resource: view(this.textures.albedo) },
        { binding: 3, resource: view(this.textures.normal) },
        { binding: 4, resource: device.createSampler({ magFilter: "linear", minFilter: "linear" }) },
        { binding: 5, resource: { buffer: this.detail.buffer } },
        { binding: 6, resource: view(this.textures.cover) },
        { binding: 7, resource: { buffer: this.list.buffer } },
        { binding: 8, resource: grain.createView() },
        { binding: 10, resource: { buffer: options.tracks.uniform } },
        { binding: 11, resource: { buffer: options.tracks.cells } },
        { binding: 12, resource: { buffer: options.tracks.quads } },
        { binding: 13, resource: { buffer: options.tracks.materials } },
        {
          binding: 9,
          resource: device.createSampler({
            magFilter: "linear", minFilter: "linear", mipmapFilter: "linear",
            addressModeU: "repeat", addressModeV: "repeat", maxAnisotropy: 16,
          }),
        },
      ],
    });

    // Not mappedAtCreation: WebKit loses index data written that way and skips the draw.
    this.indices = device.createBuffer({ size: INDEX_COUNT * 2, usage: GPUBufferUsage.INDEX | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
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

    const patch = new Uint16Array(PATCH_SUB * PATCH_SUB * 6);
    n = 0;
    for (let y = 0; y < PATCH_SUB; y++) {
      for (let x = 0; x < PATCH_SUB; x++) {
        const a = y * (PATCH_SUB + 1) + x, b = a + 1, c = a + PATCH_SUB + 1, d = c + 1;
        patch[n++] = a; patch[n++] = b; patch[n++] = c;
        patch[n++] = b; patch[n++] = d; patch[n++] = c;
      }
    }
    this.patchIndices = device.createBuffer({ size: patch.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.patchIndices, 0, patch);

    this.bounds = new BoundsReader(device, view(this.textures.height), MOST_PRODUCED, (slot, key, min, max) => {
      const latest = --this.unread[slot] === 0;
      // A read of an outdated tile would bring back the range that invalidate widened.
      if (this.cache.keyOf(slot) !== key || this.staleSince[slot] >= 0) return;
      this.heights[2 * slot] = min;
      this.heights[2 * slot + 1] = max;
      if (latest) this.lowest[slot] = min;
    });
    this.fixedBytes = SLOTS * (TILE_TEXELS * TILE_TEXELS * 8 + TILE_FINE_TEXELS * TILE_FINE_TEXELS * (4 + 4 + 4))
      // The grain texture and its mips.
      + (grain.width * grain.height * 4 * 4) / 3
      + this.records.size + this.list.buffer.size + this.indices.size + this.detail.buffer.size;
  }

  /** Rough share of the way to a first `settled`. */
  get progress(): number {
    return Math.min(this.cache.size / FIRST_VIEW, 1);
  }

  /** Every tile the last update wanted is drawn, current and done fading in. */
  get settled(): boolean {
    return (this.requestCount === 0 || this.crowded) && this.stale.length === 0 && !this.fading;
  }

  /**
   * Marks the resident tiles that features changed within these regions. Each
   * is regenerated in place when in view, fine to coarse.
   */
  invalidate(regions: readonly ChangedRegion[]): void {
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
      const spacing = tileSize(this.body.radius, level) / TILE_QUADS;
      // The same border the producer clips features with.
      const reach = spacing * (TILE_QUADS / 2 + 4) * 1.5;
      for (const r of regions) {
        // Thinner than the tile can show, even as a tint.
        if (r.width !== undefined && r.width < spacing / THINNEST) continue;
        if (Math.hypot(cx - r.centre[0], cy - r.centre[1], cz - r.centre[2]) * this.body.radius < reach + r.radius) {
          if (this.staleSince[slot] < 0) this.staleSince[slot] = this.frame;
          // Culling must not trust the old height range, or a raised tile is never redone.
          if (r.reshapes) {
            this.heights[2 * slot] = this.body.minHeight;
            this.heights[2 * slot + 1] = this.body.maxHeight;
          }
        }
      }
    }
  }

  /**
   * Selects the tiles to draw and records generation of missing ones. The
   * encoder must be submitted before the next update. `aspect` is width / height.
   * No tile is split past the `depth` level. With `freeze`, how finely the ground
   * is split stays as seen from where the camera was when it began; what is in
   * sight still follows the camera.
   */
  update(view: ViewState, encoder: GPUCommandEncoder, aspect: number, treeRange: number, depth: number, freeze: boolean): void {
    this.frame++;
    this.drawn = 0;
    this.runCount = 0;
    this.stats.tilesByLevel.fill(0);
    this.requestCount = 0;
    this.produced = 0;
    this.stale.length = 0;
    this.fading = false;
    this.crowded = false;
    this.camera.set(view, aspect);
    this.camera.waveHeight = this.ocean.maxHeight;
    this.depth = Math.min(this.finest, depth);
    if (!freeze) this.lod = this.camera;
    // Not before a first view is whole, or it would stay as coarse as it then was.
    else if (this.lod === this.camera && this.loaded) {
      this.held.set(view, aspect);
      this.held.split = this.camera.split;
      for (let i = 0; i < 3; i++) this.heldAt[i] = view.surfacePos[i];
      this.lod = this.held;
    }

    if (this.cache.get(tileKey(0, 0, 0, 0)) < 0) {
      for (let face = 0; face < ROOTS; face++) this.produce(encoder, face, 0, 0, 0, -1);
    }
    // Tiles are drawn as they are visited, near before far: ground that hides
    // other ground then spares its shading.
    this.orderFaces();
    for (const face of this.faces) {
      const slot = this.cache.get(tileKey(face, 0, 0, 0));
      this.visit(face, 0, 0, 0, slot, slot);
    }
    // Before the split factor moves: the tiles were chosen with this one.
    this.writeCamera(view.surfacePos, treeRange);
    // Demand above capacity would leave the finest tiles, the ones underfoot, missing.
    const demand = this.cache.used + this.requestCount;
    // Every morph ring moves with the factor, so faster steps than these show as pulsing bands.
    // Frozen, they stay where they are, and what does not fit shows its parent.
    if (this.lod !== this.camera) {
      // Nothing to adapt.
    } else if (demand > SLOTS - 24) this.camera.split = Math.max(MIN_SPLIT, this.camera.split * 0.996);
    else if (demand < SLOTS - 112) this.camera.split = Math.min(MAX_SPLIT, this.camera.split * 1.001);
    if (this.requestCount === 0) this.loaded = true;
    const pending = this.generate(encoder);
    this.bounds.record(encoder, this.producedSlots, this.producedKeys, this.produced);

    this.list.write(this.listData, this.drawn);
    this.patchQuads = this.tracks.patch(this.drawn, (draw) => {
      const at = 4 * (this.listData[draw] & 4095);
      const t = this.recordTiles;
      return { face: t[at] as TileId["face"], level: t[at + 1], x: t[at + 2], y: t[at + 3] };
    });
    this.stats.tilesDrawn = this.drawn;
    this.stats.tilesCached = this.cache.size;
    this.stats.tilesPending = pending;
    this.stats.gpuBytes = this.fixedBytes + this.bounds.gpuBytes + (this.producer.gpuBytes ?? 0);
  }

  /** Call once the encoder of the last update has been submitted. */
  collect(): void {
    this.bounds.collect();
  }

  /** The caller binds the Frame uniform to group 0 first. */
  draw(pass: GPURenderPassEncoder): void {
    if (this.drawn === 0) return;
    pass.setBindGroup(1, this.bindGroup);
    pass.setBindGroup(2, this.lightingBindGroup);
    pass.setBindGroup(3, this.ocean.bindGroup);
    pass.setIndexBuffer(this.indices, "uint16");
    const { terrain, water } = wire;
    if (!terrain && !water) return this.drawSolid(pass);
    // What stays solid, all with the sea's pipeline and without ruts.
    if (!(terrain && water)) {
      pass.setPipeline(this.variant(this.ocean.hulls, 0, false, terrain ? 1 : 2) ?? this.pipeline);
      pass.drawIndexed(INDEX_COUNT, this.drawn);
    }
    this.drawWire(pass, terrain && water ? 0 : terrain ? 2 : 1);
  }

  private drawSolid(pass: GPURenderPassEncoder): void {
    const wake = this.ocean.hulls;
    const open = this.tracks.active ? this.variant(wake, 1) : null;
    const patch = this.tracks.active ? this.variant(wake, 2) : null;
    // Only together: the one leaves a hole that the other fills.
    const rutted = open && patch;
    const sea = rutted ? open : (wake && this.variant(true, 0)) || this.pipeline;
    // Land tiles draw no water, so no wake either.
    const land = rutted ? (this.body.sea && this.variant(false, 1, true)) || open : this.landPipeline;
    if (land === sea) {
      pass.setPipeline(sea);
      pass.drawIndexed(INDEX_COUNT, this.drawn);
    } else {
      for (let run = 0; run < this.runCount; run++) {
        const start = this.runs[run];
        const end = run + 1 < this.runCount ? this.runs[run + 1] : this.drawn;
        pass.setPipeline(this.firstLand === (run % 2 === 0) ? land : sea);
        pass.drawIndexed(INDEX_COUNT, end - start, 0, 0, start);
      }
    }
    if (rutted && this.patchQuads > 0) {
      pass.setPipeline(patch);
      pass.setIndexBuffer(this.patchIndices, "uint16");
      pass.drawIndexed(PATCH_SUB * PATCH_SUB * 6, this.patchQuads);
    }
  }

  /** The tiles as they are without wakes and ruts; `solid` is what is drawn solid: 1 the land, 2 the water. */
  private drawWire(pass: GPURenderPassEncoder, solid: number): void {
    pass.setPipeline((this.wires[solid] ??= this.wirePipelineFor(solid)));
    pass.setIndexBuffer(lineIndices(this.device, this.indices, "uint16"), "uint32");
    pass.drawIndexed(2 * INDEX_COUNT, this.drawn);
  }

  private variant(wake: boolean, tracks: number, land = false, hide = 0): GPURenderPipeline | null {
    const key = `${wake} ${tracks} ${land} ${hide}`;
    const built = this.variants.get(key);
    if (built !== undefined) return built;
    this.variants.set(key, null);
    this.build(wake, tracks, land, hide).then((pipeline) => this.variants.set(key, pipeline), console.error);
    return null;
  }

  private orderFaces(): void {
    const faces = this.faces;
    for (let i = 1; i < ROOTS; i++) {
      const face = faces[i], toward = this.along(FACE_AXIS[face]);
      let at = i;
      for (; at > 0 && this.along(FACE_AXIS[faces[at - 1]]) < toward; at--) faces[at] = faces[at - 1];
      faces[at] = face;
    }
  }

  private along(axis: Vec3): number {
    return this.camera.x * axis[0] + this.camera.y * axis[1] + this.camera.z * axis[2];
  }

  /**
   * The child on the camera's side of both planes that halve a tile. Visiting
   * it first, its two neighbours next and the opposite one last is near to far.
   */
  private nearChild(face: number, level: number, x: number, y: number): number {
    const half = 1 / 2 ** level;
    const u = -1 + (2 * x + 1) * half, v = -1 + (2 * y + 1) * half;
    const depth = this.along(FACE_AXIS[face]);
    return (this.along(FACE_U[face]) > u * depth ? 1 : 0) | (this.along(FACE_V[face]) > v * depth ? 2 : 0);
  }

  private visit(face: number, level: number, x: number, y: number, slot: number, parentSlot: number): void {
    this.corners.set(face, level, x, y);
    const dirs = this.corners.dirs[level];
    const chord2 = this.camera.nearestChord2(dirs);
    if (!this.camera.visible(dirs, chord2, this.heights[2 * slot], this.heights[2 * slot + 1])) return;
    this.cache.touch(slot, this.frame);
    if (this.staleSince[slot] >= 0) this.stale.push(slot);
    if (this.born[slot] === -1) this.born[slot] = this.loaded ? this.frame : -Infinity;
    const fade = Math.max(0, FADE_FRAMES - (this.frame - this.born[slot]));
    if (fade > 0) this.fading = true;

    if (level < this.depth && this.drawn < SLOTS) {
      const { lod } = this;
      const distance = lod.distance(lod === this.camera ? chord2 : lod.nearestChord2(dirs));
      if (distance < lod.splitDistance(level)) {
        const standIns = this.requestChildren(face, level, x, y, slot, distance);
        // A fading tile is not yet the mesh its children start from.
        if (standIns >= 0 && fade === 0) {
          const near = this.nearChild(face, level, x, y);
          for (let i = 0; i < 4; i++) {
            const child = near ^ i;
            const cx = 2 * x + (child & 1), cy = 2 * y + (child >> 1);
            const childSlot = this.cache.get(tileKey(face, level + 1, cx, cy));
            if (childSlot >= 0) {
              this.visit(face, level + 1, cx, cy, childSlot, slot);
            } else if (standIns & (1 << child)) {
              this.emit(face, level + 1, cx, cy, slot * 5 + 1 + child, slot, STAND_IN);
            }
          }
          return;
        }
      }
    }
    this.emit(face, level, x, y, slot * 5, parentSlot, fade);
  }

  /**
   * Requests the missing children that could be seen; the others are not
   * generated, as they would nearly double the cache demand. Returns a mask of
   * the requested ones, or -1 when no child is resident and splitting is moot.
   */
  private requestChildren(face: number, level: number, x: number, y: number, slot: number, distance: number): number {
    const pad = heightPad(this.body.radius, level + 1);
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

  private emit(face: number, level: number, x: number, y: number, record: number, parentSlot: number, fade: number): void {
    // A stand-in reads its parent's heights, the record's slot like any other's.
    const land = this.lowest[Math.floor(record / 5)] > LAND_ABOVE;
    // Whether the last run is of land follows from how many there are.
    if (this.runCount === 0) {
      this.firstLand = land;
      this.runs[this.runCount++] = 0;
    } else if (land !== (this.firstLand === (this.runCount % 2 === 1))) {
      this.runs[this.runCount++] = this.drawn;
    }
    this.stats.tilesByLevel[level]++;
    this.listData[this.drawn++] = record | (parentSlot << 12) | (fade << 21);
    const key = tileKey(face, level, x, y);
    if (this.recordKeys[record] === key) return;
    this.recordKeys[record] = key;
    const tile = this.recordTiles;
    tile[4 * record] = face;
    tile[4 * record + 1] = level;
    tile[4 * record + 2] = x;
    tile[4 * record + 3] = y;
    this.corners.set(face, level, x, y);
    const dirs = this.corners.dirs[level];
    const norms = this.corners.norms[level];
    const R = this.body.radius;
    for (let c = 0; c < 4; c++) {
      splitPosition(this.recordInts, this.recordFloats, 8 * c, dirs[3 * c] * R, dirs[3 * c + 1] * R, dirs[3 * c + 2] * R);
      this.recordFloats[8 * c + 3] = norms[c];
    }
    this.recordWords[32] = level;
    // A root has no parent and never morphs; quadrant is unused there.
    this.recordWords[34] = x & 1;
    this.recordWords[35] = y & 1;
    this.device.queue.writeBuffer(this.records, record * RECORD * 4, this.recordData);
  }

  /** The camera position and, per level, the morph range and skirt depth. */
  private writeCamera(position: Vec3, treeRange: number): void {
    const f = this.detailFloats;
    splitPosition(this.detailCell, f, 0, position[0], position[1], position[2]);
    f[7] = treeRange;
    const { lod } = this;
    f[8] = lod.ground;
    // Metres to the camera from where the morph is measured.
    for (let i = 0; i < 3; i++) f[9 + i] = lod === this.camera ? 0 : position[i] - this.heldAt[i];
    this.writePaving(position);
    for (let level = 0; level <= MAX_LEVEL; level++) {
      const at = LEVELS_AT + 4 * level;
      f[at] = lod.morphStart(level);
      f[at + 1] = lod.morphEnd(level);
      f[at + 2] = Math.min(tileSize(this.body.radius, level) * 0.05, 5_000);
    }
    this.detail.write(this.detailWords);
  }

  /** Where the camera is on the paving's grid, in doubles: see paving_metres() in terrain.wgsl. */
  private writePaving([x, y, z]: Vec3): void {
    const f = this.detailFloats;
    const R = this.body.radius;
    const lon = Math.atan2(y, x);
    const axis = Math.hypot(x, y);
    const centre = Math.hypot(axis, z);
    const north = R * Math.atan2(z, axis);
    const band = Math.floor(north / PAVE_BAND);
    const wrap = (m: number) => m - PAVE_PERIOD * Math.floor(m / PAVE_PERIOD);
    f[12] = Math.cos(lon);
    f[13] = Math.sin(lon);
    f[14] = axis;
    f[15] = north - band * PAVE_BAND;
    f[16] = axis / centre;
    f[17] = z / centre;
    f[18] = centre;
    f[19] = wrap(north);
    for (let i = 0; i < 3; i++) {
      const parallel = R * Math.cos((band + i - 0.5) * PAVE_BAND / R);
      f[20 + 4 * i] = wrap(parallel * lon);
      f[21 + 4 * i] = parallel;
    }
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
      if (!this.produce(encoder, this.requestFace[best], this.requestLevel[best], this.requestX[best], this.requestY[best], this.requestParent[best])) {
        this.crowded = this.lod !== this.camera;
        break;
      }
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
      h[2 * slot] = this.body.minHeight;
      h[2 * slot + 1] = this.body.maxHeight;
    } else {
      const pad = heightPad(this.body.radius, level);
      h[2 * slot] = Math.max(this.body.minHeight, h[2 * parentSlot] - pad);
      h[2 * slot + 1] = Math.min(this.body.maxHeight, h[2 * parentSlot + 1] + pad);
    }
    const tile: TileId = { face: face as TileId["face"], level, x, y };
    this.tiles[slot] = tile;
    this.staleSince[slot] = -1;
    this.record(encoder, tile, slot, key);
    return true;
  }

  private record(encoder: GPUCommandEncoder, tile: TileId, slot: number, key: number): void {
    this.producer.produce(encoder, tile, slot, this.textures);
    this.lowest[slot] = -Infinity;
    this.unread[slot]++;
    this.producedSlots[this.produced] = slot;
    this.producedKeys[this.produced] = key;
    this.produced++;
  }
}
