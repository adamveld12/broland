/**
 * Distant trees and shrubs, one quad each drawn from baked views, a cell per
 * draw, and the trees' shadows.
 */
import { DEPTH_FORMAT, HDR_FORMAT, type ShadowCascade } from "../contracts.ts";
import { FOREST_LIGHT_WGSL } from "../forest/index.ts";
import casterShader from "./caster.wgsl" with { type: "text" };
import commonShader from "./common.wgsl" with { type: "text" };
import { CELL_WORDS, type Layer } from "./layer.ts";
import type { Library } from "./library.ts";
import { CAST_REACH, type Scene } from "./near.ts";
import { INSTANCE_STRIDE, LAYER_SHRUB, LAYER_TREE, RANK_BUCKETS } from "./place.ts";
import shader from "./quads.wgsl" with { type: "text" };
import treeShader from "./tree.wgsl" with { type: "text" };

/** Trees drawn per frame. Beyond it the range shrinks and the forest shader covers the rest. */
const MAX_TREES = 100_000;
const MAX_RANGE = 3_000;
const MIN_RANGE = 800;
/** The last shadow cascade draws this share of the trees, widened to match. */
const FAR_SHADOW_SHARE = 0.3;

export class Quads {
  /** Metres to which trees are drawn one by one. */
  range = MAX_RANGE;
  drawn = 0;

  private readonly trees: GPURenderPipeline;
  private readonly shrubs: GPURenderPipeline;
  /** Per cascade. */
  private readonly casters: GPURenderPipeline[];
  /** Visible tree slots, nearest first. */
  private readonly order: number[] = [];

  constructor(device: GPUDevice, private readonly library: Library, private readonly layers: Layer[], scene: Scene) {
    const module = device.createShaderModule({
      label: "plant quads",
      code: `${scene.lighting.wgsl}\n${commonShader}\n${treeShader}\n${FOREST_LIGHT_WGSL}\n${shader}`,
    });
    const instances: GPUVertexBufferLayout = {
      arrayStride: INSTANCE_STRIDE,
      stepMode: "instance",
      attributes: [{ shaderLocation: 3, offset: 0, format: "float32x4" }, { shaderLocation: 4, offset: 16, format: "unorm8x4" }],
    };
    const layout = device.createPipelineLayout({ bindGroupLayouts: [scene.frameLayout, scene.groupLayout, scene.lighting.layout] });
    const depthStencil: GPUDepthStencilState = { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" };
    const constants = (layer: number): Record<string, number> => {
      const { capacity, thinNear, thinMin } = layers[layer].spec;
      return { CAPACITY: capacity, THIN_NEAR: thinNear, THIN_MIN: thinMin };
    };
    const [trees, shrubs] = [["tree", LAYER_TREE], ["shrub", LAYER_SHRUB]].map(([name, layer]) => device.createRenderPipeline({
      label: `${name} quads`,
      layout,
      vertex: { module, entryPoint: `${name}_vs`, constants: constants(layer as number), buffers: [instances] },
      fragment: { module, entryPoint: `${name}_fs`, targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: "triangle-strip", cullMode: "none" },
      depthStencil,
    }));
    this.trees = trees;
    this.shrubs = shrubs;

    const caster = device.createShaderModule({ label: "tree shadows", code: `${commonShader}\n${treeShader}\n${casterShader}` });
    const casterLayout = device.createPipelineLayout({ bindGroupLayouts: [scene.casterLayout, scene.groupLayout] });
    const widened = Math.min(1 / Math.sqrt(FAR_SHADOW_SHARE), 1.6);
    this.casters = [{ WIDEN: 1, FROM: CAST_REACH }, { WIDEN: 1, FROM: 0 }, { WIDEN: widened, FROM: 0 }].map((overrides) =>
      device.createRenderPipeline({
        label: "tree shadows",
        layout: casterLayout,
        vertex: { module: caster, entryPoint: "vs", constants: { ...constants(LAYER_TREE), ...overrides }, buffers: [instances] },
        fragment: { module: caster, entryPoint: "fs", targets: [] },
        primitive: { topology: "triangle-strip", cullMode: "none" },
        depthStencil,
      }));
  }

  /**
   * Chooses the trees' range. Call once the cells are placed relative to the
   * camera, before the cell buffers are written.
   */
  update(): void {
    const layer = this.layers[LAYER_TREE];
    const { order } = this;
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
    for (let slot = 0; slot < layer.highWater; slot++) layer.cellData[slot * CELL_WORDS + 3] = this.range;
  }

  draw(pass: GPURenderPassEncoder, groups: readonly GPUBindGroup[]): void {
    this.drawn = 0;
    const trees = this.layers[LAYER_TREE];
    pass.setPipeline(this.trees);
    pass.setBindGroup(1, groups[LAYER_TREE]);
    pass.setVertexBuffer(0, trees.instances);
    for (const slot of this.order) {
      const count = trees.slots[slot]!.ranks[RANK_BUCKETS];
      pass.draw(4, count, 0, slot * trees.spec.capacity);
      this.drawn += count;
    }

    const shrubs = this.layers[LAYER_SHRUB];
    const { spec } = shrubs;
    pass.setPipeline(this.shrubs);
    pass.setBindGroup(1, groups[LAYER_SHRUB]);
    pass.setVertexBuffer(0, shrubs.instances);
    for (let v = 0; v < shrubs.visibleCount; v++) {
      const cell = shrubs.slots[shrubs.visible[v]]!;
      let nearest = Infinity;
      for (const id of cell.species) nearest = Math.min(nearest, 0.9 * this.library.middle[id]);
      if (shrubs.far[v] < nearest) continue;
      const keep = Math.min(1, Math.max(spec.thinMin, spec.thinNear / Math.max(shrubs.near[v], nearest)) * 1.25);
      const count = cell.ranks[Math.ceil(keep * RANK_BUCKETS)];
      if (count === 0) continue;
      pass.draw(4, count, 0, cell.slot * spec.capacity);
      this.drawn += count;
    }
  }

  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade, groups: readonly GPUBindGroup[]): void {
    const layer = this.layers[LAYER_TREE];
    const { spec, cellData } = layer;
    const m = cascade.viewProj;
    const bucket = cascade.index === 2 ? Math.round(FAR_SHADOW_SHARE * RANK_BUCKETS) : RANK_BUCKETS;
    pass.setPipeline(this.casters[cascade.index]);
    pass.setBindGroup(0, cascade.bindGroup);
    pass.setBindGroup(1, groups[LAYER_TREE]);
    pass.setVertexBuffer(0, layer.instances);
    for (let slot = 0; slot < layer.highWater; slot++) {
      const cell = layer.slots[slot];
      if (!cell || cell.ranks[bucket] === 0) continue;
      const at = slot * CELL_WORDS;
      const x = cellData[at], y = cellData[at + 1], z = cellData[at + 2];
      const distance = Math.sqrt(x * x + y * y + z * z);
      // The first cascade takes nearer trees from their meshes.
      if (distance - cell.radius > this.range || (cascade.index === 0 && distance + cell.radius < CAST_REACH)) continue;
      const reach = 1 + cell.radius / cascade.radius;
      if (Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > reach) continue;
      if (Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > reach) continue;
      pass.draw(4, cell.ranks[bucket], 0, slot * spec.capacity);
    }
  }
}
