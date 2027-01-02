/**
 * The plants around the camera: their cells come from the placement worker;
 * near.ts draws the close ones from their meshes and quads.ts the rest from
 * baked views.
 */
import type { Lighting, ShadowCascade, ShadowCaster, Vec3, ViewState } from "../contracts.ts";
import { SPECIES } from "../flora/index.ts";
import { rotate, type MVec3 } from "../nav/math.ts";
import type { PaintStore } from "../paint/index.ts";
import type { FeatureData } from "../vector/snapshot.ts";
import type { ChangedRegion, VectorRegion } from "../vector/types.ts";
import { startWorker } from "../shell/worker.ts";
import { splitPosition } from "../upload.ts";
import { CELL_WORDS, HEADER_WORDS, Layer } from "./layer.ts";
import { Library, MAX_SPECIES } from "./library.ts";
import { Near, NEAR_COUNT_BYTES, type Scene } from "./near.ts";
import { SELECT_COUNT_BYTES } from "./select.ts";
import type { TreeCounts } from "../shell/profiler.ts";
import { INSTANCE_STRIDE, LAYER_SHRUB, LAYER_TREE, LAYERS } from "./place.ts";
import { Quads } from "./quads.ts";
import { Sway } from "./sway.ts";
import type { CitySites } from "../cities/sites.ts";
import type { Air } from "../sky/air.ts";
import type { Wind } from "../wind/index.ts";
import type { Body } from "../bodies/body.ts";
import { Views } from "./views.ts";
import type { FromWorker, ToWorker } from "./worker.ts";

const UPLOADS_PER_FRAME = 6;
/** Camera movement, metres, before the worker is told. */
const REPORT_STEP = 3;
/** The worker's features reach this far, metres: past the farthest cell it may build before the next copy. */
const FEATURE_RADIUS = 5_700;
/** Farthest that a city goes from its middle, metres. */
const CITY_REACH = 16_000;
/** Trees this near, metres, are there before the plants count as settled; the rest follow. */
const SETTLE_REACH = 2_000;
const FEATURE_STEP = 500;
/** A copy per this many milliseconds at most, while features keep changing. */
const FEATURE_INTERVAL = 100;
const TAKEN: ToWorker = { type: "taken" };
const CAMERA_RIGHT: Vec3 = [1, 0, 0];
const CAMERA_UP: Vec3 = [0, 1, 0];
const CAMERA_FORWARD: Vec3 = [0, 0, -1];

/** A tree as it is drawn. */
export interface Tree {
  /** Foot of the trunk, surface axes, metres. */
  readonly point: Vec3;
  /** Radius of the trunk, metres. */
  readonly trunk: number;
  readonly height: number;
}

/** No trunk is thicker than this, metres. */
const MAX_TRUNK = 6;
/**
 * Metres over the ground above which the tree quads' depth is drawn ahead of the ground, and below which no
 * longer. Measured in forest on an M2 Max: a loss of 1 ms under 10 m, a gain from 30 m of up to 5 ms.
 */
const COVER_ON = 35;
const COVER_OFF = 25;

/** The rivers, lakes, roads and cities that plants keep out of. */
export interface PlantFeatures {
  readonly body: Body;
  readonly cities: Pick<CitySites, "near">;
  snapshot(region: VectorRegion): FeatureData;
  onChange(listener: (regions: readonly VectorRegion[]) => void): void;
}

/** What draws the plants once the flora has loaded. */
interface Drawing {
  readonly views: Views;
  readonly near: Near;
  readonly quads: Quads;
  /** Per layer. */
  readonly groups: GPUBindGroup[];
}

export class Plants implements ShadowCaster {
  private feltAt = -Infinity;
  private readonly layers: Layer[];
  private readonly library: Library;
  private readonly scene: Scene;
  private drawing: Drawing | null = null;
  /** The instances of each slot of the tree layer, as uploaded. */
  private readonly treeData: { floats: Float32Array; bytes: Uint8Array }[] = [];
  private readonly sway: Sway;
  /** The trees drawn, near and far, for the debug HUD. */
  readonly counts: TreeCounts = {
    bytes: NEAR_COUNT_BYTES + SELECT_COUNT_BYTES,
    copy: (encoder, to, offset) => {
      if (!this.drawing) return false;
      this.drawing.near.copyCounts(encoder, to, offset);
      this.drawing.quads.copyCounts(encoder, to, offset + NEAR_COUNT_BYTES);
      return true;
    },
    count: (words) => this.drawing!.near.countTrees(words) + this.drawing!.quads.countTrees(words.subarray(NEAR_COUNT_BYTES / 4)),
  };
  private readonly worker = startWorker(PLANTS_WORKER_URL);
  /** Messages from the worker not yet applied. */
  private readonly inbox: FromWorker[] = [];
  private inboxAt = 0;
  /** What the worker last heard about the camera. */
  private sentPos: Vec3 = [0, 0, 0];
  private sentState = -1;
  /** Where the worker's copy of the features is centred, and what changed since. */
  private featuresAt: Vec3 | null = null;
  private featuresSent = 0;
  private readonly changed: VectorRegion[] = [];
  /** Paint the worker has not been sent. */
  private readonly repainted: ChangedRegion[] = [];
  private readonly repaintedTiles = new Set<number>();
  private paintSent = 0;
  /** Messages the worker must act on, sent and reflected in its last reach. */
  private sent = 0;
  private built = 0;
  /** Metres along the ground to which the worker's cells are there. */
  private reach = 0;
  /** The same for the tree cells alone, which bound the trees' range. */
  private treeReach = 0;
  private covering = false;
  /** The placement worker failed. */
  private off = false;
  private readonly right: MVec3 = [0, 0, 0];
  private readonly up: MVec3 = [0, 0, 0];
  private readonly forward: MVec3 = [0, 0, 0];
  /** Per species, the distance of the nearest cell of the layer that has it. */
  private readonly nearest = new Float64Array(MAX_SPECIES);
  /** One cell, as `Cell` in common.wgsl, and its views. */
  private readonly cellData = new ArrayBuffer(CELL_WORDS * 4);
  private readonly cellInts = new Int32Array(this.cellData);
  private readonly cellFloats = new Float32Array(this.cellData);
  private readonly cellWords = new Uint32Array(this.cellData);

  constructor(
    private readonly device: GPUDevice,
    body: Body,
    frameLayout: GPUBindGroupLayout,
    private readonly lighting: Lighting,
    casterLayout: GPUBindGroupLayout,
    private readonly features: PlantFeatures,
    private readonly paint: PaintStore,
    wind: Wind,
    air: Air,
  ) {
    this.sway = new Sway(device, wind, air);
    features.onChange((regions) => void this.changed.push(...regions));
    paint.onChange(({ regions, tiles }) => {
      this.repainted.push(...regions);
      for (const id of tiles) this.repaintedTiles.add(id);
    });
    this.worker.onmessage = ({ data }: MessageEvent<FromWorker>) => void this.inbox.push(data);
    this.worker.onerror = (event) => {
      // A worker that cannot load or has crashed stays down; the rest of the app carries on.
      event.preventDefault();
      this.worker.terminate();
      this.off = true;
      console.error(`Plants are off: ${PLANTS_WORKER_URL} failed. ${event.message ?? "It could not be loaded."}`);
    };
    this.send({ type: "init", body });
    this.layers = LAYERS.map((spec) => new Layer(device, spec));
    this.library = new Library(device);

    const vertex = GPUShaderStage.VERTEX, fragment = GPUShaderStage.FRAGMENT, both = vertex | fragment;
    const array: GPUTextureBindingLayout = { viewDimension: "2d-array" };
    const storage: GPUBufferBindingLayout = { type: "read-only-storage" };
    const groupLayout = device.createBindGroupLayout({
      label: "plants",
      entries: [
        { binding: 0, visibility: vertex, buffer: storage },
        { binding: 1, visibility: both, buffer: { type: "uniform" } },
        { binding: 2, visibility: both, texture: array },
        { binding: 3, visibility: both, sampler: {} },
        { binding: 4, visibility: fragment, texture: array },
        { binding: 5, visibility: fragment, texture: array },
        { binding: 6, visibility: fragment, texture: array },
        { binding: 7, visibility: fragment, sampler: {} },
        { binding: 8, visibility: vertex, buffer: storage },
        { binding: 9, visibility: vertex, buffer: storage },
        { binding: 10, visibility: vertex, buffer: storage },
        { binding: 11, visibility: vertex, buffer: { type: "uniform" } },
      ],
    });
    this.scene = { body, frameLayout, groupLayout, casterLayout, lighting };
  }

  /** For a rehearsal: makes what waits for the flora, without any. */
  rehearse(): void {
    const { library, device } = this;
    const atlas = device.createTexture({ size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING });
    library.loaded = { species: [], vertices: library.table, indices: library.table, atlas };
    this.start();
  }

  /** Ends the workers; the buffers and textures go with the device's owner. */
  destroy(): void {
    this.worker.terminate();
    this.library.destroy();
  }

  /** Metres to which trees are drawn one by one. */
  get treeRange(): number {
    return this.drawing?.quads.range ?? LAYERS[LAYER_TREE].range;
  }

  /** Whether `trees` was asked in the last second, so that the cells around the camera are to stay true. */
  get felt(): boolean {
    return performance.now() - this.feltAt < 1000;
  }

  /** Trees whose trunk comes within `radius` metres of `at`, along the ground; none where no cell is built yet. */
  trees(at: Vec3, radius: number): Tree[] {
    this.feltAt = performance.now();
    const { slots, highWater, spec } = this.layers[LAYER_TREE];
    const k = 1 / Math.hypot(at[0], at[1], at[2]);
    const ux = at[0] * k, uy = at[1] * k, uz = at[2] * k;
    /** Squared distance from `at` across the ground. */
    const across = (x: number, y: number, z: number): number => {
      const dx = x - at[0], dy = y - at[1], dz = z - at[2];
      const rise = dx * ux + dy * uy + dz * uz;
      return dx * dx + dy * dy + dz * dz - rise * rise;
    };
    // Half a cell's diagonal and a little over.
    const cellReach = radius + MAX_TRUNK + spec.size * 0.75;
    const found: Tree[] = [];
    for (let slot = 0; slot < highWater; slot++) {
      const cell = slots[slot];
      // The far side of the planet is also no distance across the ground.
      if (!cell || cell.ox * ux + cell.oy * uy + cell.oz * uz < 0 || across(cell.ox, cell.oy, cell.oz) > cellReach ** 2) continue;
      const { floats, bytes } = this.treeData[slot];
      for (let n = 0; n < bytes.length; n += INSTANCE_STRIDE) {
        const f = n / 4;
        const x = cell.ox + floats[f], y = cell.oy + floats[f + 1], z = cell.oz + floats[f + 2];
        const species = SPECIES[bytes[n + 19]];
        const scale = floats[f + 3];
        const trunk = (species.trunk ?? 0) * scale;
        if (across(x, y, z) > (radius + trunk) ** 2) continue;
        found.push({ point: [x, y, z], trunk, height: 0.5 * (species.height[0] + species.height[1]) * scale });
      }
    }
    return found;
  }

  get gpuBytes(): number {
    const { drawing } = this;
    let bytes = this.library.gpuBytes + this.sway.buffer.size;
    for (const layer of this.layers) bytes += layer.instances.size + layer.cells.buffer.size;
    if (drawing) bytes += drawing.views.gpuBytes + drawing.near.gpuBytes + drawing.quads.gpuBytes;
    return bytes;
  }

  /** The cells and views around the camera are there, or plants are off and none will be. */
  get settled(): boolean {
    if (this.off || this.library.failed) return true;
    return this.drawing !== null && this.built === this.sent && this.reach >= SETTLE_REACH && !this.drawing.views.baking;
  }

  /** Rough share of the way to `settled`. Cells fill an area, so their share goes with the reach squared. */
  get progress(): number {
    return 0.35 * this.library.progress + 0.65 * Math.min(this.reach / SETTLE_REACH, 1) ** 2;
  }

  /** Keeps trees and shrubs out of a circle (metres) around a unit surface direction. */
  exclude(dir: Vec3, trees = 6, shrubs = 2): void {
    this.send({ type: "exclude", dir: [dir[0], dir[1], dir[2]], trees, shrubs });
  }

  /**
   * `aspect` is the viewport's width over height, for culling; `step` the real
   * seconds the wind moves them on. Records compute work for this frame's draws.
   */
  update(view: ViewState, aspect: number, encoder: GPUCommandEncoder, step: number): void {
    this.sway.update(view, step);
    this.stream(view);
    this.library.update();
    if (!this.drawing && this.library.loaded) this.drawing = this.start();

    const q = view.orientation;
    const right = rotate(q, CAMERA_RIGHT, this.right);
    const up = rotate(q, CAMERA_UP, this.up);
    const forward = rotate(q, CAMERA_FORWARD, this.forward);
    const tanY = Math.tan(view.fovY / 2), tanX = tanY * aspect;
    this.cull(view, tanX, tanY);
    const { drawing } = this;
    if (!drawing) return;
    drawing.quads.update(encoder, this.treeReach, right, up, forward, tanX, tanY);
    this.wantViews(drawing);
    drawing.views.update(encoder);
    for (const layer of this.layers) layer.cells.write(layer.headerWords);
    drawing.near.update(encoder, right, up, forward, tanX, tanY);
  }

  /** Keeps the cells around the camera built and uploaded, as `update` does, without preparing a picture of them. */
  stream(view: ViewState): void {
    this.sendFeatures(view);
    this.sendPaint();
    this.report(view);
    this.receive();
  }

  /** Whether `draw` has any cell to draw from this frame. */
  get inView(): boolean {
    return this.drawing !== null && this.layers.some((layer) => layer.visibleCount > 0);
  }

  draw(pass: GPURenderPassEncoder): void {
    const { drawing } = this;
    if (!drawing) return;
    pass.setBindGroup(2, this.lighting.bindGroup);
    // Meshes first: they hide much of what stands behind them.
    drawing.near.draw(pass, drawing.groups);
    drawing.quads.draw(pass, drawing.groups);
  }

  /**
   * Whether drawing the trees' depth ahead of the ground saves more than it costs, `altitude` metres over
   * the ground: from above the crowns they hide much of it, from among them too little. Call once a frame.
   */
  coverPays(altitude: number | null): boolean {
    this.covering = altitude !== null && altitude > (this.covering ? COVER_OFF : COVER_ON);
    return this.covering;
  }

  /**
   * Depth only, of the parts of the tree quads that fill their pixels. Near meshes are left out: their thin
   * gaps fall between pixel centres and leave specks of sky.
   */
  drawCover(pass: GPURenderPassEncoder): void {
    const { drawing } = this;
    if (!drawing) return;
    pass.setBindGroup(2, this.lighting.bindGroup);
    drawing.quads.drawCover(pass, drawing.groups);
  }

  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade): void {
    const { drawing } = this;
    if (!drawing) return;
    drawing.quads.drawShadow(pass, cascade, drawing.groups);
    if (cascade.index === 0) drawing.near.drawShadow(pass, cascade, drawing.groups);
  }

  private start(): Drawing {
    const { device, library, layers, scene } = this;
    const loaded = library.loaded!;
    const views = new Views(device, library);
    views.prepare(loaded.species);
    const near = new Near(device, library, layers, scene);
    const quads = new Quads(device, library, layers, scene);
    const smooth = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
    const repeating = device.createSampler({
      magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", maxAnisotropy: 2,
    });
    const groups = layers.map((layer) => device.createBindGroup({
      layout: scene.groupLayout,
      entries: [
        { binding: 0, resource: { buffer: layer.cells.buffer } },
        { binding: 1, resource: { buffer: library.table } },
        { binding: 2, resource: views.treeDepth.texture.createView({ dimension: "2d-array" }) },
        { binding: 3, resource: smooth },
        { binding: 4, resource: views.treeColor.texture.createView({ dimension: "2d-array" }) },
        { binding: 5, resource: views.shrubColor.texture.createView({ dimension: "2d-array" }) },
        { binding: 6, resource: loaded.atlas.createView({ dimension: "2d-array" }) },
        { binding: 7, resource: repeating },
        { binding: 8, resource: { buffer: layer.instances } },
        { binding: 9, resource: { buffer: near.list } },
        { binding: 10, resource: { buffer: near.bases } },
        { binding: 11, resource: { buffer: this.sway.buffer } },
      ],
    }));
    return { views, near, quads, groups };
  }

  /** Asks for the views of the species around, nearest first. */
  private wantViews({ views, quads }: Drawing): void {
    const { nearest } = this;
    for (const i of [LAYER_TREE, LAYER_SHRUB]) {
      const layer = this.layers[i];
      const range = i === LAYER_TREE ? quads.range : layer.spec.range;
      nearest.fill(Infinity);
      for (let slot = 0; slot < layer.highWater; slot++) {
        const cell = layer.slots[slot];
        if (!cell) continue;
        const x = layer.offsets[3 * slot], y = layer.offsets[3 * slot + 1], z = layer.offsets[3 * slot + 2];
        const distance = Math.sqrt(x * x + y * y + z * z) - cell.radius;
        if (distance > range) continue;
        for (const id of cell.species) if (distance < nearest[id]) nearest[id] = distance;
      }
      for (let id = 0; id < nearest.length; id++) {
        if (nearest[id] < Infinity) views.want(id, i === LAYER_TREE, nearest[id]);
      }
    }
  }

  private send(message: ToWorker): void {
    if (message !== TAKEN) this.sent++;
    this.worker.postMessage(message);
  }

  /** Keeps the worker's features around the camera up to date; before `report`, so cells are built with them. */
  private sendFeatures(view: ViewState): void {
    const altitude = view.altitudeGround;
    if (altitude === null || altitude >= LAYERS[LAYER_TREE].range) return;
    const [x, y, z] = view.surfacePos;
    const at = this.featuresAt;
    const moved = !at || Math.hypot(x - at[0], y - at[1], z - at[2]) > FEATURE_STEP;
    const now = performance.now();
    if (!moved && (this.changed.length === 0 || now - this.featuresSent < FEATURE_INTERVAL)) return;
    const k = 1 / Math.hypot(x, y, z);
    const centre: Vec3 = [x * k, y * k, z * k];
    const data = this.features.snapshot({ centre, radius: FEATURE_RADIUS });
    this.send({ type: "features", data, cities: this.features.cities.near(centre, (FEATURE_RADIUS + CITY_REACH) / this.features.body.radius), changed: this.changed });
    this.changed.length = 0;
    this.featuresAt = [x, y, z];
    this.featuresSent = now;
  }

  private sendPaint(): void {
    const now = performance.now();
    if (this.repainted.length === 0 || now - this.paintSent < FEATURE_INTERVAL) return;
    this.send({ type: "paint", delta: this.paint.delta(this.repaintedTiles), changed: this.repainted });
    this.repainted.length = 0;
    this.repaintedTiles.clear();
    this.paintSent = now;
  }

  private report(view: ViewState): void {
    const pos = view.surfacePos;
    const altitude = view.altitudeGround;
    // Which layers may generate; a change is news even without movement.
    let state = 0;
    for (let i = 0; i < LAYERS.length; i++) {
      const spec = LAYERS[i];
      if (altitude !== null && altitude < spec.range && view.speed < spec.maxSpeed) state |= 1 << i;
    }
    const last = this.sentPos;
    const dx = pos[0] - last[0], dy = pos[1] - last[1], dz = pos[2] - last[2];
    if (state === this.sentState && dx * dx + dy * dy + dz * dz < REPORT_STEP ** 2) return;
    this.sentState = state;
    this.sentPos = [pos[0], pos[1], pos[2]];
    this.send({ type: "view", pos: this.sentPos, altitude, speed: view.speed });
  }

  /** Applies the worker's messages in order, uploading a few cells per frame. */
  private receive(): void {
    let uploads = 0;
    while (this.inboxAt < this.inbox.length && uploads < UPLOADS_PER_FRAME) {
      const message = this.inbox[this.inboxAt++];
      if (message.type === "reach") {
        this.built = message.seen;
        this.reach = message.metres;
        this.treeReach = message.trees;
        continue;
      }
      if (message.type === "evict") {
        this.layers[message.layer].slots[message.slot] = null;
        continue;
      }
      const layer = this.layers[message.layer];
      const { cell, data } = message;
      layer.slots[cell.slot] = cell;
      layer.highWater = Math.max(layer.highWater, cell.slot + 1);
      this.device.queue.writeBuffer(layer.instances, cell.slot * layer.spec.capacity * INSTANCE_STRIDE, data);
      if (message.layer === LAYER_TREE) this.treeData[cell.slot] = { floats: new Float32Array(data), bytes: new Uint8Array(data) };
      const up = Math.sqrt(cell.ox * cell.ox + cell.oy * cell.oy + cell.oz * cell.oz);
      const floats = this.cellFloats;
      splitPosition(this.cellInts, floats, 0, cell.ox, cell.oy, cell.oz);
      floats[8] = cell.ox / up;
      floats[9] = cell.oy / up;
      floats[10] = cell.oz / up;
      floats.set(cell.normal, 12);
      layer.cells.write(this.cellWords, CELL_WORDS, HEADER_WORDS + cell.slot * CELL_WORDS);
      this.send(TAKEN);
      uploads++;
    }
    if (this.inboxAt === this.inbox.length) this.inbox.length = this.inboxAt = 0;
  }

  /** Places every resident cell relative to the camera, then lists those in view. */
  private cull(view: ViewState, tanX: number, tanY: number): void {
    const { right, up, forward } = this;
    const secY = Math.hypot(1, tanY), secX = Math.hypot(1, tanX);
    const [px, py, pz] = view.surfacePos;

    for (const layer of this.layers) {
      splitPosition(layer.headerInts, layer.headerFloats, 0, px, py, pz);
      let visible = 0;
      for (let slot = 0; slot < layer.highWater; slot++) {
        const cell = layer.slots[slot];
        if (!cell) continue;
        const x = cell.ox - px, y = cell.oy - py, z = cell.oz - pz;
        const r = cell.radius;
        // Cells out of view still cast shadows into it.
        layer.offsets[3 * slot] = x;
        layer.offsets[3 * slot + 1] = y;
        layer.offsets[3 * slot + 2] = z;
        const distance = Math.sqrt(x * x + y * y + z * z);
        if (distance - r > layer.spec.range) continue;
        const depth = x * forward[0] + y * forward[1] + z * forward[2];
        if (depth < -r) continue;
        if (Math.abs(x * right[0] + y * right[1] + z * right[2]) > depth * tanX + r * secX) continue;
        if (Math.abs(x * up[0] + y * up[1] + z * up[2]) > depth * tanY + r * secY) continue;
        layer.visible[visible] = slot;
        layer.near[visible] = Math.max(distance - r, 0);
        layer.far[visible] = distance + r;
        visible++;
      }
      layer.visibleCount = visible;
    }
  }
}
