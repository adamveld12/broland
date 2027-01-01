/**
 * Distant trees and shrubs, one quad each drawn from baked views, and the
 * trees' shadows. Trees are chosen one by one on the GPU, shrubs a cell per draw.
 */
import { bodyWgsl } from "../bodies/body.ts";
import { DEPTH_FORMAT, HDR_FORMAT, SCENE_SAMPLES, type ShadowCascade, type Vec3 } from "../contracts.ts";
import { FOREST_LIGHT_WGSL } from "../forest/index.ts";
import casterShader from "./caster.wgsl" with { type: "text" };
import type { Layer } from "./layer.ts";
import { COMMON_WGSL, type Library } from "./library.ts";
import { CAST_REACH, type Scene } from "./near.ts";
import { INSTANCE_STRIDE, LAYER_SHRUB, LAYER_TREE, LAYERS, RANK_BUCKETS } from "./place.ts";
import shader from "./quads.wgsl" with { type: "text" };
import { Select, SEGMENTS } from "./select.ts";
import frameShader from "../frame.wgsl" with { type: "text" };
import treeShader from "./tree.wgsl" with { type: "text" };
import { wire, wirePipeline } from "../wireframe.ts";

/**
 * Trees of the cells in view, counted whole, which is more than are drawn.
 * Beyond it the range shrinks and the forest shader covers the rest.
 */
const MAX_TREES = 420_000;
const MAX_RANGE = LAYERS[LAYER_TREE].range;
const MIN_RANGE = 800;
/** Metres in which the range is chosen. */
const RANGE_STEP = 100;
/** Farthest tree shadows from views, metres. */
const SHADOW_RANGE = 3_000;
/** The last shadow cascade draws this share of the trees, widened to match. */
const FAR_SHADOW_SHARE = 0.3;

export class Quads {
  /** Metres to which trees are drawn one by one. */
  range = MIN_RANGE;
  private readonly trees: GPURenderPipeline;
  private readonly smallTrees: GPURenderPipeline;
  private readonly shrubs: GPURenderPipeline;
  private readonly treeCover: GPURenderPipeline;
  private readonly smallCover: GPURenderPipeline;
  /** Per cascade. */
  private readonly casters: GPURenderPipeline[];
  private readonly select: Select;
  private readonly makeWires: () => GPURenderPipeline[];
  /** The wireframe's pipelines, once shown. */
  private wires: GPURenderPipeline[] | null = null;
  /** Trees of the cells in view by distance. */
  private readonly rings = new Uint32Array(MAX_RANGE / RANGE_STEP + 1);

  constructor(device: GPUDevice, private readonly library: Library, private readonly layers: Layer[], scene: Scene) {
    this.select = new Select(device, library, layers[LAYER_TREE]);
    const module = device.createShaderModule({
      label: "plant quads",
      code: `${bodyWgsl(scene.body)}${frameShader}\n${scene.lighting.wgsl}\n${COMMON_WGSL}\n${treeShader}\n${FOREST_LIGHT_WGSL}\n${shader}`,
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
    const listed: GPUVertexBufferLayout = {
      arrayStride: 4,
      stepMode: "instance",
      attributes: [{ shaderLocation: 0, offset: 0, format: "uint32" }],
    };
    const describe = (name: string, layer: number, buffers: GPUVertexBufferLayout[]): GPURenderPipelineDescriptor => ({
        label: `${name} quads`,
        layout,
        vertex: { module, entryPoint: `${name}_vs`, constants: constants(layer), buffers },
        fragment: { module, entryPoint: `${name}_fs`, targets: [{ format: HDR_FORMAT }] },
        primitive: { topology: "triangle-strip", cullMode: "none" },
        depthStencil,
        multisample: { count: SCENE_SAMPLES },
      });
    const drawn = [describe("tree", LAYER_TREE, [listed]), describe("small", LAYER_TREE, [listed]), describe("shrub", LAYER_SHRUB, [instances])];
    [this.trees, this.smallTrees, this.shrubs] = drawn.map((each) => device.createRenderPipeline(each));
    this.makeWires = () => drawn.map((each) => wirePipeline(device, each, "plants"));
    const cover = (name: string): GPURenderPipeline =>
      device.createRenderPipeline({
        label: `${name} cover`,
        layout,
        vertex: { module, entryPoint: `${name}_cover_vs`, constants: constants(LAYER_TREE), buffers: [listed] },
        fragment: { module, entryPoint: `${name}_cover_fs`, targets: [] },
        primitive: { topology: "triangle-strip", cullMode: "none" },
        depthStencil,
      });
    this.treeCover = cover("tree");
    this.smallCover = cover("small");

    const caster = device.createShaderModule({ label: "tree shadows", code: `${COMMON_WGSL}\n${treeShader}\n${casterShader}` });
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

  get gpuBytes(): number {
    return this.select.gpuBytes;
  }

  copyCounts(encoder: GPUCommandEncoder, to: GPUBuffer, offset: number): void {
    this.select.copyCounts(encoder, to, offset);
  }

  countTrees(words: Uint32Array): number {
    return this.select.countTrees(words);
  }

  /**
   * Chooses the trees' range, at most `reach` metres, to which their cells are
   * there, and records the choice of trees. Call once the cells are placed
   * relative to the camera; their headers may be written after.
   */
  update(encoder: GPUCommandEncoder, reach: number, right: Vec3, up: Vec3, forward: Vec3, tanX: number, tanY: number): void {
    const layer = this.layers[LAYER_TREE];
    const { rings, select } = this;
    rings.fill(0);
    select.clear();
    for (let v = 0; v < layer.visibleCount; v++) {
      const slot = layer.visible[v];
      const trees = layer.slots[slot]!.ranks[RANK_BUCKETS];
      rings[(layer.near[v] / RANGE_STEP) | 0] += trees;
      if (layer.near[v] <= this.range) select.add(slot, trees);
    }
    let target = Math.min(MAX_RANGE, reach);
    for (let ring = 0, total = 0; ring < rings.length; ring++) {
      total += rings[ring];
      if (total <= MAX_TREES) continue;
      target = Math.min(target, ring * RANGE_STEP);
      break;
    }
    // Eased, so that turning the camera does not make far trees jump.
    this.range += (Math.max(target, MIN_RANGE) - this.range) * 0.03;
    layer.headerFloats[3] = this.range;
    // For a 1080 line picture, whatever the size it is drawn at.
    select.update(encoder, right, up, forward, tanX, tanY, (2 * tanY) / 1080);
  }

  draw(pass: GPURenderPassEncoder, groups: readonly GPUBindGroup[]): void {
    const [trees, smallTrees, shrubPipeline] = wire.plants ? (this.wires ??= this.makeWires()) : [this.trees, this.smallTrees, this.shrubs];
    pass.setPipeline(trees);
    pass.setBindGroup(1, groups[LAYER_TREE]);
    this.select.draw(pass, 0);
    pass.setPipeline(smallTrees);
    for (let segment = 1; segment < SEGMENTS; segment++) this.select.draw(pass, segment);

    const shrubs = this.layers[LAYER_SHRUB];
    const { spec } = shrubs;
    pass.setPipeline(shrubPipeline);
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
    }
  }

  /** Depth only, of the trees' closed parts. */
  drawCover(pass: GPURenderPassEncoder, groups: readonly GPUBindGroup[]): void {
    pass.setBindGroup(1, groups[LAYER_TREE]);
    pass.setPipeline(this.treeCover);
    this.select.draw(pass, 0);
    pass.setPipeline(this.smallCover);
    for (let segment = 1; segment < SEGMENTS; segment++) this.select.draw(pass, segment);
  }

  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade, groups: readonly GPUBindGroup[]): void {
    const layer = this.layers[LAYER_TREE];
    const { spec, offsets } = layer;
    const m = cascade.viewProj;
    const bucket = cascade.index === 2 ? Math.round(FAR_SHADOW_SHARE * RANK_BUCKETS) : RANK_BUCKETS;
    pass.setPipeline(this.casters[cascade.index]);
    pass.setBindGroup(0, cascade.bindGroup);
    pass.setBindGroup(1, groups[LAYER_TREE]);
    pass.setVertexBuffer(0, layer.instances);
    for (let slot = 0; slot < layer.highWater; slot++) {
      const cell = layer.slots[slot];
      if (!cell || cell.ranks[bucket] === 0) continue;
      const x = offsets[3 * slot], y = offsets[3 * slot + 1], z = offsets[3 * slot + 2];
      const distance = Math.sqrt(x * x + y * y + z * z);
      // The first cascade takes nearer trees from their meshes.
      if (distance - cell.radius > Math.min(this.range, SHADOW_RANGE) || (cascade.index === 0 && distance + cell.radius < CAST_REACH)) continue;
      const reach = 1 + cell.radius / cascade.radius;
      if (Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > reach) continue;
      if (Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > reach) continue;
      pass.draw(4, cell.ranks[bucket], 0, slot * spec.capacity);
    }
  }
}
