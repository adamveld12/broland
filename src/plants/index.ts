import { DEPTH_FORMAT, HDR_FORMAT, type ShadowCascade, type ShadowCaster, type Vec3, type ViewState } from "../contracts.ts";
import { rotate, type MVec3 } from "../nav/math.ts";
import type { FeatureData } from "../vector/snapshot.ts";
import type { VectorRegion } from "../vector/types.ts";
import commonShader from "./common.wgsl" with { type: "text" };
import { CELL_WORDS, Layer } from "./layer.ts";
import { buildMeshes, LAYER_TREE, VERTEX_STRIDE, type Mesh } from "./meshes.ts";
import { INSTANCE_STRIDE, LAYERS, RANK_BUCKETS } from "./place.ts";
import shader from "./plants.wgsl" with { type: "text" };
import { TreeLayer } from "./trees.ts";
import type { FromWorker, ToWorker } from "./worker.ts";

const UPLOADS_PER_FRAME = 6;
/** Camera movement, metres, before the worker is told. */
const REPORT_STEP = 3;
/** The worker's features reach this far, metres: past the farthest cell it may build before the next copy. */
const FEATURE_RADIUS = 4_000;
const FEATURE_STEP = 500;
/** A copy per this many milliseconds at most, while features keep changing. */
const FEATURE_INTERVAL = 100;
const TAKEN: ToWorker = { type: "taken" };
/** Height above the root that impostors turn about, per layer. */
const PIVOT = [0.15, 0.5];
const CAMERA_RIGHT: Vec3 = [1, 0, 0];
const CAMERA_UP: Vec3 = [0, 1, 0];
const CAMERA_FORWARD: Vec3 = [0, 0, -1];

/** The rivers, lakes and roads that plants keep out of. */
export interface PlantFeatures {
  snapshot(region: VectorRegion): FeatureData;
  onChange(listener: (regions: readonly VectorRegion[]) => void): void;
}

/** How one of the mesh layers, grass or shrubs, is drawn. */
interface Meshed {
  readonly layer: Layer;
  readonly group: GPUBindGroup;
  /** Per level of detail: the dithering pipeline, then the solid one. */
  readonly pipelines: GPURenderPipeline[];
}

const VERTEX_BUFFERS: GPUVertexBufferLayout[] = [
  {
    arrayStride: VERTEX_STRIDE,
    attributes: [
      { shaderLocation: 0, offset: 0, format: "float32x3" },
      { shaderLocation: 1, offset: 12, format: "snorm8x4" },
      { shaderLocation: 2, offset: 16, format: "unorm8x4" },
    ],
  },
  {
    arrayStride: INSTANCE_STRIDE,
    stepMode: "instance",
    attributes: [
      { shaderLocation: 3, offset: 0, format: "float32x4" },
      { shaderLocation: 4, offset: 16, format: "unorm8x4" },
    ],
  },
];

export class Plants implements ShadowCaster {
  private readonly layers: Layer[];
  private readonly meshed: Meshed[];
  private readonly trees: TreeLayer;
  private readonly vertices: GPUBuffer;
  private readonly indices: GPUBuffer;
  private readonly meshes: Mesh[][];
  private readonly worker = new Worker(PLANTS_WORKER_URL, { type: "module" });
  /** Messages from the worker not yet applied. */
  private readonly inbox: FromWorker[] = [];
  private inboxAt = 0;
  private pending = 0;
  /** What the worker last heard about the camera. */
  private sentPos: Vec3 = [0, 0, 0];
  private sentState = -1;
  /** Where the worker's copy of the features is centred, and what changed since. */
  private featuresAt: Vec3 | null = null;
  private featuresSent = 0;
  private readonly changed: VectorRegion[] = [];
  private drawnCount = 0;
  private readonly right: MVec3 = [0, 0, 0];
  private readonly up: MVec3 = [0, 0, 0];
  private readonly forward: MVec3 = [0, 0, 0];

  constructor(
    private readonly device: GPUDevice,
    seed: number,
    frameLayout: GPUBindGroupLayout,
    private readonly lighting: { wgsl: string; layout: GPUBindGroupLayout; bindGroup: GPUBindGroup },
    casterLayout: GPUBindGroupLayout,
    private readonly features: PlantFeatures,
  ) {
    features.onChange((regions) => void this.changed.push(...regions));
    this.worker.onmessage = ({ data }: MessageEvent<FromWorker>) => void this.inbox.push(data);
    this.worker.onerror = (event) => {
      // A worker that cannot load or has crashed stays down; the rest of the app carries on.
      event.preventDefault();
      this.worker.terminate();
      this.pending = 0;
      console.error(`Plants are off: ${PLANTS_WORKER_URL} failed. ${event.message ?? "It could not be loaded."}`);
    };
    this.send({ type: "init", seed });
    const { vertices, indices, meshes } = buildMeshes(device);
    this.vertices = vertices;
    this.indices = indices;
    this.meshes = meshes;

    const cellLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } }],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, cellLayout, lighting.layout] });
    const module = device.createShaderModule({ label: "plants", code: `${lighting.wgsl}\n${commonShader}\n${shader}` });
    this.layers = LAYERS.map((spec) => new Layer(device, spec));
    this.trees = new TreeLayer(device, seed, this.layers[LAYER_TREE], frameLayout, lighting, casterLayout);
    this.meshed = this.layers.filter((layer) => layer.spec.id !== LAYER_TREE).map((layer) => {
      const { spec } = layer;
      const group = device.createBindGroup({ layout: cellLayout, entries: [{ binding: 0, resource: { buffer: layer.cellBuffer } }] });
      const pipelines: GPURenderPipeline[] = [];
      for (let variant = 0; variant < 6; variant++) {
        const lod = variant >> 1;
        pipelines.push(device.createRenderPipeline({
          label: `plants ${spec.id} ${lod}`,
          layout,
          vertex: {
            module,
            entryPoint: "vs",
            constants: {
              CAPACITY: spec.capacity,
              // The first level has no fade in; the last fades out at the end of the range.
              IN_AT: lod === 0 ? -1000 : spec.lodAt[lod - 1],
              IN_WIDTH: lod === 0 ? 1 : spec.lodWidth[lod - 1],
              OUT_AT: lod === 2 ? spec.range * 0.9 : spec.lodAt[lod],
              OUT_WIDTH: lod === 2 ? spec.range * 0.1 : spec.lodWidth[lod],
              THIN_NEAR: spec.thinNear,
              THIN_MIN: spec.thinMin,
              IMPOSTOR: lod === 2 ? 1 : 0,
              PIVOT: PIVOT[spec.id],
            },
            buffers: VERTEX_BUFFERS,
          },
          fragment: { module, entryPoint: variant & 1 ? "fs_solid" : "fs", targets: [{ format: HDR_FORMAT }] },
          primitive: { topology: "triangle-list", cullMode: "none" },
          depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
        }));
      }
      return { layer, group, pipelines };
    });
  }

  /** Metres to which trees are drawn one by one. */
  get treeRange(): number {
    return this.trees.range;
  }

  get stats(): { drawn: number; pending: number; gpuBytes: number } {
    let gpuBytes = this.vertices.size + this.indices.size + this.trees.gpuBytes;
    for (const layer of this.layers) gpuBytes += layer.instances.size + layer.cellBuffer.size;
    return { drawn: this.drawnCount, pending: this.pending + this.inbox.length - this.inboxAt, gpuBytes };
  }

  /** Keeps trees and shrubs out of a circle (metres) around a unit surface direction. */
  exclude(dir: Vec3, trees = 6, shrubs = 2): void {
    this.send({ type: "exclude", dir: [dir[0], dir[1], dir[2]], trees, shrubs });
  }

  /** `aspect` is the viewport's width over height, for culling. */
  update(view: ViewState, aspect: number = globalThis.innerWidth / globalThis.innerHeight || 16 / 9): void {
    this.sendFeatures(view);
    this.report(view);
    this.receive();
    this.cull(view, aspect);
  }

  private send(message: ToWorker): void {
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
    const data = this.features.snapshot({ centre: [x * k, y * k, z * k], radius: FEATURE_RADIUS });
    this.send({ type: "features", data, changed: this.changed });
    this.changed.length = 0;
    this.featuresAt = [x, y, z];
    this.featuresSent = now;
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
      if (message.type === "evict") {
        this.layers[message.layer].slots[message.slot] = null;
        continue;
      }
      this.pending = message.pending;
      if (message.type === "pending") continue;
      const layer = this.layers[message.layer];
      const { cell, data } = message;
      layer.slots[cell.slot] = cell;
      layer.highWater = Math.max(layer.highWater, cell.slot + 1);
      this.device.queue.writeBuffer(layer.instances, cell.slot * layer.spec.capacity * INSTANCE_STRIDE, data);
      if (message.layer === LAYER_TREE) this.trees.store(cell.slot, data);
      const up = Math.sqrt(cell.ox * cell.ox + cell.oy * cell.oy + cell.oz * cell.oz);
      const at = cell.slot * CELL_WORDS + 4;
      layer.cellData[at] = cell.ox / up;
      layer.cellData[at + 1] = cell.oy / up;
      layer.cellData[at + 2] = cell.oz / up;
      layer.cellData.set(cell.normal, at + 4);
      this.send(TAKEN);
      uploads++;
    }
    if (this.inboxAt === this.inbox.length) this.inbox.length = this.inboxAt = 0;
  }

  /** Places every resident cell relative to the camera, then lists those in view. */
  private cull(view: ViewState, aspect: number): void {
    const q = view.orientation;
    const right = rotate(q, CAMERA_RIGHT, this.right);
    const up = rotate(q, CAMERA_UP, this.up);
    const forward = rotate(q, CAMERA_FORWARD, this.forward);
    const tanY = Math.tan(view.fovY / 2), tanX = tanY * aspect;
    const secY = Math.hypot(1, tanY), secX = Math.hypot(1, tanX);
    const [px, py, pz] = view.surfacePos;

    for (const layer of this.layers) {
      let visible = 0;
      for (let slot = 0; slot < layer.highWater; slot++) {
        const cell = layer.slots[slot];
        if (!cell) continue;
        const x = cell.ox - px, y = cell.oy - py, z = cell.oz - pz;
        const r = cell.radius;
        const at = slot * CELL_WORDS;
        // Cells out of view still cast shadows into it.
        layer.cellData[at] = x;
        layer.cellData[at + 1] = y;
        layer.cellData[at + 2] = z;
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
      if (layer.spec.id === LAYER_TREE) this.trees.update(forward, Math.hypot(tanX, tanY));
      if (layer.highWater > 0) this.device.queue.writeBuffer(layer.cellBuffer, 0, layer.cellData, 0, layer.highWater * CELL_WORDS);
    }
  }

  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade): void {
    this.trees.drawShadow(pass, cascade);
  }

  draw(pass: GPURenderPassEncoder): void {
    pass.setBindGroup(2, this.lighting.bindGroup);
    this.trees.draw(this.device, pass);
    this.drawnCount = this.trees.drawn;
    pass.setVertexBuffer(0, this.vertices);
    pass.setIndexBuffer(this.indices, "uint16");
    for (const { layer, group, pipelines } of this.meshed) {
      if (layer.visibleCount === 0) continue;
      const { spec } = layer;
      pass.setBindGroup(1, group);
      pass.setVertexBuffer(1, layer.instances);
      for (let lod = 0; lod < 3; lod++) {
        const from = lod === 0 ? 0 : spec.lodAt[lod - 1] - spec.lodWidth[lod - 1];
        const to = lod === 2 ? spec.range : spec.lodAt[lod] + spec.lodWidth[lod];
        // Where this level is complete: between its fade in and its fade out.
        const wholeFrom = lod === 0 ? 0 : spec.lodAt[lod - 1] + spec.lodWidth[lod - 1];
        const wholeTo = lod === 2 ? spec.range * 0.8 : spec.lodAt[lod] - spec.lodWidth[lod];
        let bound = -1;
        for (let v = 0; v < layer.visibleCount; v++) {
          if (layer.near[v] > to || layer.far[v] < from) continue;
          // Solid unless one of the two dithered bands crosses the cell.
          const fadesIn = layer.near[v] < wholeFrom && layer.far[v] > from;
          const fadesOut = layer.far[v] > wholeTo && layer.near[v] < to;
          const variant = lod * 2 + (fadesIn || fadesOut ? 0 : 1);
          if (variant !== bound) pass.setPipeline(pipelines[bound = variant]);
          const cell = layer.slots[layer.visible[v]]!;
          // The nearest distance this level can show in the cell bounds how many survive thinning.
          const nearest = Math.max(layer.near[v], from);
          const keep = Math.min(1, Math.max(spec.thinMin, spec.thinNear / nearest) * 1.25);
          const bucket = Math.ceil(keep * RANK_BUCKETS);
          const count = cell.ranks[bucket];
          if (count === 0) continue;
          const mesh = this.meshes[spec.id][lod];
          pass.drawIndexed(mesh.indexCount, count, mesh.firstIndex, mesh.baseVertex, cell.slot * spec.capacity);
          this.drawnCount += count;
        }
      }
    }
  }
}
