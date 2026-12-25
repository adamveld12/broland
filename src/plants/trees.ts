/**
 * Draws the tree layer's cells: the trees near the camera as meshes, the rest as
 * quads from depth views, and all of them into the shadow maps.
 */
import { DEPTH_FORMAT, HDR_FORMAT, type ShadowCascade, type Vec3 } from "../contracts.ts";
import { FOREST_LIGHT_WGSL } from "../forest/index.ts";
import { createTrees, TREE_VERTEX_STRIDE, type Trees } from "../trees/index.ts";
import casterShader from "./caster.wgsl" with { type: "text" };
import commonShader from "./common.wgsl" with { type: "text" };
import { CELL_WORDS, type Layer } from "./layer.ts";
import { INSTANCE_STRIDE, RANK_BUCKETS } from "./place.ts";
import shader from "./trees.wgsl" with { type: "text" };

/** Trees drawn per frame. Beyond it the range shrinks and the forest shader covers the rest. */
const MAX_TREES = 100_000;
const MAX_RANGE = 3_000;
const MIN_RANGE = 800;
/** Meshes dissolve into quads between these distances. */
const FADE_FROM = 80;
const FADE_TO = 100;
/** Meshes per species; more than a closed stand holds within FADE_TO. */
const NEAR_CAPACITY = 1024;
/** Bytes per mesh instance: the cell's instance, then the cell. */
const NEAR_STRIDE = INSTANCE_STRIDE + 4;
/** A mesh instance's height and reach, for culling. */
const NEAR_REACH = 25;
/** The last shadow cascade draws this share of the trees, widened to match. */
const FAR_SHADOW_SHARE = 0.3;

const INSTANCE_ATTRIBUTES: GPUVertexAttribute[] = [
  { shaderLocation: 3, offset: 0, format: "float32x4" },
  { shaderLocation: 4, offset: 16, format: "unorm8x4" },
];

export class TreeLayer {
  /** Metres to which trees are drawn one by one. */
  range = MAX_RANGE;
  drawn = 0;

  private readonly trees: Trees;
  private readonly group: GPUBindGroup;
  private readonly quads: GPURenderPipeline;
  /** Solid, then dissolving. */
  private readonly meshes: GPURenderPipeline[];
  /** Full and thinned. */
  private readonly casters: GPURenderPipeline[];
  /** The instances of each slot, as uploaded. */
  private readonly data: (Uint32Array | undefined)[] = [];
  private readonly near: GPUBuffer[];
  /** Mesh instances, by species and then whether they dissolve: species + 2 * fading. */
  private readonly nearData = [0, 1, 2, 3].map(() => new Uint32Array((NEAR_CAPACITY * NEAR_STRIDE) / 4));
  private readonly nearCount = [0, 0, 0, 0];
  /** Visible slots, nearest first. */
  private readonly order: number[] = [];

  constructor(
    device: GPUDevice,
    seed: number,
    private readonly layer: Layer,
    frameLayout: GPUBindGroupLayout,
    lighting: { wgsl: string; layout: GPUBindGroupLayout },
    casterLayout: GPUBindGroupLayout,
  ) {
    const trees = createTrees(device, seed);
    this.trees = trees;
    const groupLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } }, ...trees.layoutEntries(1)],
    });
    this.group = device.createBindGroup({
      layout: groupLayout,
      entries: [{ binding: 0, resource: { buffer: layer.cellBuffer } }, ...trees.bindEntries(1)],
    });
    this.near = this.nearData.map((data) =>
      device.createBuffer({ label: "near trees", size: data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }));

    const constants = { CAPACITY: layer.spec.capacity, THIN_NEAR: layer.spec.thinNear, THIN_MIN: layer.spec.thinMin };
    const module = device.createShaderModule({ label: "trees", code: `${lighting.wgsl}\n${commonShader}\n${trees.wgsl(1, 1)}\n${FOREST_LIGHT_WGSL}\n${shader}` });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, groupLayout, lighting.layout] });
    const depthStencil: GPUDepthStencilState = { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" };
    const color = (label: string, vertex: string, fragment: string, topology: GPUPrimitiveTopology, buffers: GPUVertexBufferLayout[]): GPURenderPipeline =>
      device.createRenderPipeline({
        label,
        layout: pipelineLayout,
        vertex: { module, entryPoint: vertex, constants: { ...constants, FADE_FROM, FADE_TO }, buffers },
        fragment: { module, entryPoint: fragment, targets: [{ format: HDR_FORMAT }] },
        primitive: { topology, cullMode: "none" },
        depthStencil,
      });
    const instances: GPUVertexBufferLayout = { arrayStride: INSTANCE_STRIDE, stepMode: "instance", attributes: INSTANCE_ATTRIBUTES };
    // Locations 0 to 2 are unused by quads; slot 0 is bound to the instances for them.
    this.quads = color("tree quads", "quad_vs", "quad_fs", "triangle-strip", [instances]);
    this.meshes = ["mesh_solid_fs", "mesh_fs"].map((fragment) => color("tree meshes", "mesh_vs", fragment, "triangle-list", [
      { arrayStride: TREE_VERTEX_STRIDE, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "unorm8x4" }] },
      { arrayStride: NEAR_STRIDE, stepMode: "instance", attributes: [...INSTANCE_ATTRIBUTES, { shaderLocation: 5, offset: INSTANCE_STRIDE, format: "uint32" }] },
    ]));

    const caster = device.createShaderModule({ label: "tree shadows", code: `${commonShader}\n${trees.wgsl(1, 1)}\n${casterShader}` });
    const casterPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [casterLayout, groupLayout] });
    this.casters = [1, Math.min(1 / Math.sqrt(FAR_SHADOW_SHARE), 1.6)].map((WIDEN) =>
      device.createRenderPipeline({
        label: "tree shadows",
        layout: casterPipelineLayout,
        vertex: { module: caster, entryPoint: "vs", constants: { ...constants, WIDEN }, buffers: [instances] },
        fragment: { module: caster, entryPoint: "fs", targets: [] },
        primitive: { topology: "triangle-strip", cullMode: "none" },
        depthStencil,
      }));
  }

  get gpuBytes(): number {
    return this.trees.vertices.size + this.trees.indices.size + this.near[0].size * this.near.length;
  }

  store(slot: number, data: ArrayBuffer): void {
    this.data[slot] = new Uint32Array(data);
  }

  /**
   * Chooses the range and lists the meshes. Call once the layer's cells are
   * placed relative to the camera, before its cell buffer is written.
   */
  update(forward: Vec3, tanHalf: number): void {
    const { layer, order } = this;
    const { cellData } = layer;
    order.length = layer.visibleCount;
    const distances = layer.near;
    for (let v = 0; v < layer.visibleCount; v++) order[v] = v;
    order.sort((a, b) => distances[a] - distances[b]);
    let total = 0, target = MAX_RANGE;
    for (let n = 0; n < order.length; n++) {
      const v = order[n];
      order[n] = layer.visible[v];
      total += layer.slots[order[n]]!.ranks[RANK_BUCKETS];
      if (total > MAX_TREES) {
        target = Math.max(distances[v], MIN_RANGE);
        order.length = n + 1;
        break;
      }
    }
    // Eased, so that turning the camera does not make far trees jump.
    this.range += (target - this.range) * 0.03;

    this.nearCount.fill(0);
    for (let slot = 0; slot < layer.highWater; slot++) {
      const cell = layer.slots[slot];
      if (!cell) continue;
      const at = slot * CELL_WORDS;
      cellData[at + 3] = this.range;
      const x = cellData[at], y = cellData[at + 1], z = cellData[at + 2];
      if (Math.sqrt(x * x + y * y + z * z) - cell.radius > FADE_TO) continue;
      const data = this.data[slot]!;
      const floats = new Float32Array(data.buffer);
      for (let i = 0, n = cell.ranks[RANK_BUCKETS]; i < n; i++) {
        const w = i * (INSTANCE_STRIDE / 4);
        const tx = x + floats[w], ty = y + floats[w + 1], tz = z + floats[w + 2];
        const square = tx * tx + ty * ty + tz * tz;
        if (square > FADE_TO * FADE_TO) continue;
        const depth = tx * forward[0] + ty * forward[1] + tz * forward[2];
        // Outside a cone around the view.
        if (depth < -NEAR_REACH || square - depth * depth > (Math.max(depth, 0) * tanHalf + NEAR_REACH) ** 2) continue;
        const list = (data[w + 4] >>> 24) + (square > FADE_FROM * FADE_FROM ? 2 : 0);
        const count = this.nearCount[list];
        if (count === NEAR_CAPACITY) continue;
        const to = count * (NEAR_STRIDE / 4);
        const out = this.nearData[list];
        for (let k = 0; k < INSTANCE_STRIDE / 4; k++) out[to + k] = data[w + k];
        out[to + INSTANCE_STRIDE / 4] = slot;
        this.nearCount[list] = count + 1;
      }
    }
  }

  draw(device: GPUDevice, pass: GPURenderPassEncoder): void {
    const { layer, trees } = this;
    this.drawn = 0;
    pass.setBindGroup(1, this.group);
    pass.setVertexBuffer(0, trees.vertices);
    pass.setIndexBuffer(trees.indices, "uint16");
    for (let list = 0; list < 4; list++) {
      const count = this.nearCount[list];
      if (count === 0) continue;
      device.queue.writeBuffer(this.near[list], 0, this.nearData[list], 0, count * (NEAR_STRIDE / 4));
      pass.setPipeline(this.meshes[list >> 1]);
      pass.setVertexBuffer(1, this.near[list]);
      const mesh = trees.meshes[list & 1];
      pass.drawIndexed(mesh.indexCount, count, mesh.firstIndex, mesh.baseVertex);
    }
    pass.setPipeline(this.quads);
    pass.setVertexBuffer(0, layer.instances);
    for (const slot of this.order) {
      const count = layer.slots[slot]!.ranks[RANK_BUCKETS];
      pass.draw(4, count, 0, slot * layer.spec.capacity);
      this.drawn += count;
    }
  }

  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade): void {
    const { layer } = this;
    const { spec, cellData } = layer;
    const m = cascade.viewProj;
    const thinned = cascade.index === 2;
    const bucket = thinned ? Math.round(FAR_SHADOW_SHARE * RANK_BUCKETS) : RANK_BUCKETS;
    pass.setPipeline(this.casters[thinned ? 1 : 0]);
    pass.setBindGroup(0, cascade.bindGroup);
    pass.setBindGroup(1, this.group);
    pass.setVertexBuffer(0, layer.instances);
    for (let slot = 0; slot < layer.highWater; slot++) {
      const cell = layer.slots[slot];
      if (!cell || cell.ranks[bucket] === 0) continue;
      const at = slot * CELL_WORDS;
      const x = cellData[at], y = cellData[at + 1], z = cellData[at + 2];
      if (Math.sqrt(x * x + y * y + z * z) - cell.radius > this.range) continue;
      const reach = 1 + cell.radius / cascade.radius;
      if (Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > reach) continue;
      if (Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > reach) continue;
      pass.draw(4, cell.ranks[bucket], 0, slot * spec.capacity);
    }
  }
}
