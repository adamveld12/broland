import { DEPTH_FORMAT, HDR_FORMAT, type ShadowCascade, type ShadowCaster, type Vec3, type ViewState } from "../contracts.ts";
import { rotate, type MVec3 } from "../nav/math.ts";
import casterShader from "./caster.wgsl" with { type: "text" };
import commonShader from "./common.wgsl" with { type: "text" };
import { buildMeshes, LAYER_TREE, VERTEX_STRIDE, type Mesh } from "./meshes.ts";
import { INSTANCE_STRIDE, LAYERS, RANK_BUCKETS, type Cell, type LayerSpec } from "./place.ts";
import shader from "./plants.wgsl" with { type: "text" };
import type { FromWorker, ToWorker } from "./worker.ts";

const UPLOADS_PER_FRAME = 6;
/** Camera movement, metres, before the worker is told. */
const REPORT_STEP = 3;
const TAKEN: ToWorker = { type: "taken" };
/** Words per cell in the storage buffer; matches `Cell` in plants.wgsl. */
const CELL_WORDS = 8;
/** Height above the root that impostors turn about, per layer. */
const PIVOT = [0.15, 0.5, 6];
const CAMERA_RIGHT: Vec3 = [1, 0, 0];
const CAMERA_UP: Vec3 = [0, 1, 0];
const CAMERA_FORWARD: Vec3 = [0, 0, -1];

class Layer {
  readonly instances: GPUBuffer;
  readonly cellBuffer: GPUBuffer;
  readonly cellData: Float32Array<ArrayBuffer>;
  readonly group: GPUBindGroup;
  /** Per level of detail: the dithering pipeline, then the solid one. */
  readonly pipelines: GPURenderPipeline[] = [];
  readonly slots: (Cell | null)[];
  /** Slots that pass the frustum this frame, with their distance range. */
  readonly visible: Int32Array;
  readonly near: Float64Array;
  readonly far: Float64Array;
  visibleCount = 0;
  highWater = 0;

  constructor(device: GPUDevice, readonly spec: LayerSpec, layout: GPUBindGroupLayout) {
    this.instances = device.createBuffer({
      label: "plant instances",
      size: spec.slots * spec.capacity * INSTANCE_STRIDE,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.cellData = new Float32Array(spec.slots * CELL_WORDS);
    this.cellBuffer = device.createBuffer({ label: "plant cells", size: this.cellData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: this.cellBuffer } }] });
    this.slots = new Array<Cell | null>(spec.slots).fill(null);
    this.visible = new Int32Array(spec.slots);
    this.near = new Float64Array(spec.slots);
    this.far = new Float64Array(spec.slots);
  }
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
  private readonly casters: Mesh[];
  private readonly casterPipeline: GPURenderPipeline;
  private readonly vertices: GPUBuffer;
  private readonly indices: GPUBuffer;
  private readonly meshes: Mesh[][][];
  private readonly worker = new Worker(PLANTS_WORKER_URL, { type: "module" });
  /** Messages from the worker not yet applied. */
  private readonly inbox: FromWorker[] = [];
  private inboxAt = 0;
  private pending = 0;
  /** What the worker last heard about the camera. */
  private sentPos: Vec3 = [0, 0, 0];
  private sentState = -1;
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
  ) {
    this.worker.onmessage = ({ data }: MessageEvent<FromWorker>) => void this.inbox.push(data);
    this.worker.onerror = (event) => {
      // A worker that cannot load or has crashed stays down; the rest of the app carries on.
      event.preventDefault();
      this.worker.terminate();
      this.pending = 0;
      console.error(`Plants are off: ${PLANTS_WORKER_URL} failed. ${event.message ?? "It could not be loaded."}`);
    };
    this.send({ type: "init", seed });
    const { vertices, indices, meshes, casters } = buildMeshes(device);
    this.vertices = vertices;
    this.indices = indices;
    this.meshes = meshes;
    this.casters = casters;

    const cellLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } }],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, cellLayout, lighting.layout] });
    const module = device.createShaderModule({ label: "plants", code: `${lighting.wgsl}\n${commonShader}\n${shader}` });
    const caster = device.createShaderModule({ label: "plant shadows", code: `${commonShader}\n${casterShader}` });
    const trees = LAYERS[LAYER_TREE];
    this.casterPipeline = device.createRenderPipeline({
      label: "plant shadows",
      layout: device.createPipelineLayout({ bindGroupLayouts: [casterLayout, cellLayout] }),
      vertex: {
        module: caster,
        entryPoint: "vs",
        constants: { CAPACITY: trees.capacity, THIN_NEAR: trees.thinNear, THIN_MIN: trees.thinMin },
        buffers: VERTEX_BUFFERS,
      },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
    });
    this.layers = LAYERS.map((spec) => {
      const layer = new Layer(device, spec, cellLayout);
      for (let variant = 0; variant < 6; variant++) {
        const lod = variant >> 1;
        layer.pipelines.push(device.createRenderPipeline({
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
              // Only trees cast, so only they must look past their own caster.
              LIFT: spec.id !== LAYER_TREE ? 0 : lod === 2 ? 2.6 : 0.5,
            },
            buffers: VERTEX_BUFFERS,
          },
          fragment: { module, entryPoint: variant & 1 ? "fs_solid" : "fs", targets: [{ format: HDR_FORMAT }] },
          primitive: { topology: "triangle-list", cullMode: "none" },
          depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" },
        }));
      }
      return layer;
    });
  }

  get stats(): { drawn: number; pending: number; gpuBytes: number } {
    let gpuBytes = this.vertices.size + this.indices.size;
    for (const layer of this.layers) gpuBytes += layer.instances.size + layer.cellBuffer.size;
    return { drawn: this.drawnCount, pending: this.pending + this.inbox.length - this.inboxAt, gpuBytes };
  }

  /** Keeps trees and shrubs out of a circle (metres) around a unit surface direction. */
  exclude(dir: Vec3, trees = 6, shrubs = 2): void {
    this.send({ type: "exclude", dir: [dir[0], dir[1], dir[2]], trees, shrubs });
  }

  /** `aspect` is the viewport's width over height, for culling. */
  update(view: ViewState, aspect: number = globalThis.innerWidth / globalThis.innerHeight || 16 / 9): void {
    this.report(view);
    this.receive();
    this.cull(view, aspect);
  }

  private send(message: ToWorker): void {
    this.worker.postMessage(message);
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
      const up = Math.sqrt(cell.ox * cell.ox + cell.oy * cell.oy + cell.oz * cell.oz);
      const at = cell.slot * CELL_WORDS + 4;
      layer.cellData[at] = cell.ox / up;
      layer.cellData[at + 1] = cell.oy / up;
      layer.cellData[at + 2] = cell.oz / up;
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
      if (layer.highWater > 0) this.device.queue.writeBuffer(layer.cellBuffer, 0, layer.cellData, 0, layer.highWater * CELL_WORDS);
    }
  }

  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade): void {
    const layer = this.layers[LAYER_TREE];
    const { spec, cellData } = layer;
    const m = cascade.viewProj;
    pass.setPipeline(this.casterPipeline);
    pass.setBindGroup(0, cascade.bindGroup);
    pass.setBindGroup(1, layer.group);
    pass.setVertexBuffer(0, this.vertices);
    pass.setVertexBuffer(1, layer.instances);
    pass.setIndexBuffer(this.indices, "uint16");
    for (let slot = 0; slot < layer.highWater; slot++) {
      const cell = layer.slots[slot];
      if (!cell) continue;
      const at = slot * CELL_WORDS;
      const x = cellData[at], y = cellData[at + 1], z = cellData[at + 2];
      const distance = Math.sqrt(x * x + y * y + z * z);
      if (distance - cell.radius > spec.range) continue;
      const reach = 1 + cell.radius / cascade.radius;
      if (Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > reach) continue;
      if (Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > reach) continue;
      const keep = Math.min(1, Math.max(spec.thinMin, spec.thinNear / Math.max(distance - cell.radius, 1)) * 1.25);
      const bucket = Math.ceil(keep * RANK_BUCKETS);
      for (let species = 0; species < spec.species; species++) {
        const count = cell.ranks[species * (RANK_BUCKETS + 1) + bucket];
        if (count === 0) continue;
        const mesh = cascade.index === 0 ? this.meshes[LAYER_TREE][species][1] : this.casters[species];
        pass.drawIndexed(mesh.indexCount, count, mesh.firstIndex, mesh.baseVertex, slot * spec.capacity + cell.first[species]);
      }
    }
  }

  draw(pass: GPURenderPassEncoder): void {
    this.drawnCount = 0;
    pass.setBindGroup(2, this.lighting.bindGroup);
    pass.setVertexBuffer(0, this.vertices);
    pass.setIndexBuffer(this.indices, "uint16");
    for (const layer of this.layers) {
      if (layer.visibleCount === 0) continue;
      const { spec } = layer;
      pass.setBindGroup(1, layer.group);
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
          if (variant !== bound) pass.setPipeline(layer.pipelines[bound = variant]);
          const cell = layer.slots[layer.visible[v]]!;
          // The nearest distance this level can show in the cell bounds how many survive thinning.
          const nearest = Math.max(layer.near[v], from);
          const keep = Math.min(1, Math.max(spec.thinMin, spec.thinNear / nearest) * 1.25);
          const bucket = Math.ceil(keep * RANK_BUCKETS);
          for (let species = 0; species < spec.species; species++) {
            const count = cell.ranks[species * (RANK_BUCKETS + 1) + bucket];
            if (count === 0) continue;
            const mesh = this.meshes[spec.id][species][lod];
            pass.drawIndexed(mesh.indexCount, count, mesh.firstIndex, mesh.baseVertex, cell.slot * spec.capacity + cell.first[species]);
            this.drawnCount += count;
          }
        }
      }
    }
  }
}
