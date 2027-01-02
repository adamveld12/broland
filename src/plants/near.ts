/**
 * The plants near the camera, drawn from their meshes. A compute pass sorts the
 * instances of the nearby cells into one list, and one indirect draw, per
 * species and level of detail.
 */
import { bodyWgsl, type Body } from "../bodies/body.ts";
import { DEPTH_FORMAT, HDR_FORMAT, SCENE_SAMPLES, type Lighting, type ShadowCascade, type Vec3 } from "../contracts.ts";
import { FOREST_LIGHT_WGSL } from "../forest/index.ts";
import { Mirror } from "../upload.ts";
import cullShader from "./cull.wgsl" with { type: "text" };
import type { Layer } from "./layer.ts";
import { COMMON_WGSL, MAX_SPECIES, type Library, type Loaded } from "./library.ts";
import meshShader from "./meshes.wgsl" with { type: "text" };
import frameShader from "../frame.wgsl" with { type: "text" };
import { LAYER_GRASS, LAYER_TREE, RANK_BUCKETS } from "./place.ts";
import { VERTEX_STRIDE } from "./shared.ts";
import treeShader from "./tree.wgsl" with { type: "text" };
import { lineIndices, wire, wirePipeline } from "../wireframe.ts";

/** Trees nearer than this cast leafy shadows from their meshes; farther ones cast from their views. */
export const CAST_REACH = 60;
/** Levels per species: near detail, middle detail, shadow. */
const LEVELS = 3;
const BINS = MAX_SPECIES * LEVELS;
/** Entries in the lists of all draws together. */
const LIST_CAPACITY = 1 << 19;
/** Bytes of the arguments of all draws. */
export const NEAR_COUNT_BYTES = BINS * 20;

export interface Scene {
  readonly body: Body;
  readonly frameLayout: GPUBindGroupLayout;
  readonly groupLayout: GPUBindGroupLayout;
  readonly casterLayout: GPUBindGroupLayout;
  readonly lighting: Lighting;
}

export class Near {
  readonly list: GPUBuffer;
  readonly bases: GPUBuffer;

  /** Every bin's number, bound as a vertex buffer to tell a draw its own. */
  private readonly bins: GPUBuffer;
  private readonly args: GPUBuffer;
  private readonly counts: GPUBuffer;
  private readonly camera: Mirror;
  private readonly cameraData = new Float32Array(12);
  private readonly cameraWords = new Uint32Array(this.cameraData.buffer);
  private readonly jobs: Mirror[];
  private readonly jobData: Uint32Array<ArrayBuffer>[];
  private readonly jobCount: number[] = [];
  private readonly jobSize: number[] = [];
  /** Per species, a bit per level that some cell may need. */
  private readonly present = new Uint8Array(MAX_SPECIES);
  private readonly countPipelines: GPUComputePipeline[];
  private readonly fillPipelines: GPUComputePipeline[];
  private readonly layoutPipeline: GPUComputePipeline;
  private readonly shared: GPUBindGroup;
  private readonly cullGroups: GPUBindGroup[];
  private readonly meshPipelines: GPURenderPipeline[];
  private readonly castPipeline: GPURenderPipeline;
  private readonly device: GPUDevice;
  private readonly makeWires: () => GPURenderPipeline[];
  /** The wireframe's pipelines, once shown. */
  private wires: GPURenderPipeline[] | null = null;
  /** Whether the draws of the levels that are seen count the indices of lines. */
  private lined = false;

  constructor(device: GPUDevice, private readonly library: Library, private readonly layers: Layer[], scene: Scene) {
    const buffer = (label: string, size: number, usage: number): GPUBuffer => device.createBuffer({ label, size, usage });
    this.list = buffer("plant lists", LIST_CAPACITY * 4, GPUBufferUsage.STORAGE);
    this.bases = buffer("plant list starts", BINS * 4, GPUBufferUsage.STORAGE);
    this.args = buffer("plant draws", BINS * 20, GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
    this.counts = buffer("plant counts", BINS * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.camera = new Mirror(device, buffer("plant culling", 48, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST));
    this.bins = buffer("plant draw bins", BINS * 4, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST);
    device.queue.writeBuffer(this.bins, 0, Uint32Array.from({ length: BINS }, (_, i) => i));
    const args = new Uint32Array(BINS * 5);
    library.loaded!.species.forEach((model, id) => {
      for (let level = 0; level < LEVELS; level++) {
        const mesh = model.meshes[level === 0 ? 0 : 1];
        args.set([mesh.indexCount, 0, mesh.firstIndex, mesh.baseVertex, 0], (id * LEVELS + level) * 5);
      }
    });
    device.queue.writeBuffer(this.args, 0, args);
    this.jobData = layers.map((layer) => new Uint32Array(layer.spec.slots * 2));
    this.jobs = this.jobData.map((data) =>
      new Mirror(device, buffer("plant cull jobs", data.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)));

    const compute = GPUShaderStage.COMPUTE;
    const entry = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({ binding, visibility: compute, buffer: { type } });
    const sharedLayout = device.createBindGroupLayout({
      entries: [entry(0, "uniform"), entry(1, "storage"), entry(2, "storage"), entry(3, "storage"), entry(4, "storage")],
    });
    const cullLayout = device.createBindGroupLayout({
      entries: [entry(0, "read-only-storage"), entry(1, "uniform"), entry(2, "read-only-storage"), entry(3, "read-only-storage")],
    });
    this.shared = device.createBindGroup({
      layout: sharedLayout,
      entries: [this.camera.buffer, this.counts, this.list, this.bases, this.args].map((b, binding) => ({ binding, resource: { buffer: b } })),
    });
    this.cullGroups = layers.map((layer, i) => device.createBindGroup({
      layout: cullLayout,
      entries: [layer.cells.buffer, library.table, layer.instances, this.jobs[i].buffer]
        .map((b, binding) => ({ binding, resource: { buffer: b } })),
    }));

    const constants = layers.map(({ spec }) => ({ CAPACITY: spec.capacity, THIN_NEAR: spec.thinNear, THIN_MIN: spec.thinMin }));
    const cull = device.createShaderModule({ label: "plant culling", code: `${COMMON_WGSL}\n${cullShader}` });
    const cullPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [sharedLayout, cullLayout] });
    const computePipeline = (entryPoint: string, overrides: Record<string, number>): GPUComputePipeline =>
      device.createComputePipeline({ label: "plant culling", layout: cullPipelineLayout, compute: { module: cull, entryPoint, constants: overrides } });
    const sorter = (FILL: number): GPUComputePipeline[] =>
      constants.map((c, layer) => computePipeline("sort", { ...c, TREES: layer === LAYER_TREE ? 1 : 0, FILL }));
    this.countPipelines = sorter(0);
    this.fillPipelines = sorter(1);
    this.layoutPipeline = computePipeline("layout_lists", {});

    const code = `${bodyWgsl(scene.body)}${frameShader}\n${scene.lighting.wgsl}\n${COMMON_WGSL}\n${treeShader}\n${FOREST_LIGHT_WGSL}\n${meshShader}`;
    const module = device.createShaderModule({ label: "plant meshes", code });
    const vertexBuffers: GPUVertexBufferLayout[] = [{
      arrayStride: VERTEX_STRIDE,
      attributes: [
        { shaderLocation: 0, offset: 0, format: "float16x4" },
        { shaderLocation: 1, offset: 8, format: "float16x2" },
        { shaderLocation: 2, offset: 12, format: "snorm8x4" },
        { shaderLocation: 3, offset: 16, format: "unorm8x4" },
      ],
    }, {
      // No stride: every instance of a draw reads the number it is bound at.
      arrayStride: 0,
      stepMode: "instance",
      attributes: [{ shaderLocation: 4, offset: 0, format: "uint32" }],
    }];
    const depthStencil: GPUDepthStencilState = { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "greater" };
    const layout = device.createPipelineLayout({ bindGroupLayouts: [scene.frameLayout, scene.groupLayout, scene.lighting.layout] });
    const meshes: GPURenderPipelineDescriptor[] = constants.map((c, layer) => ({
      label: "plant meshes",
      layout,
      vertex: { module, entryPoint: "vs", constants: { ...c, TREES: layer === LAYER_TREE ? 1 : 0 }, buffers: vertexBuffers },
      fragment: { module, entryPoint: "fs", targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil,
      multisample: { count: SCENE_SAMPLES },
    }));
    this.meshPipelines = meshes.map((describe) => device.createRenderPipeline(describe));
    this.makeWires = () => meshes.map((describe) => wirePipeline(device, describe, "plants"));
    this.device = device;
    this.castPipeline = device.createRenderPipeline({
      label: "leafy shadows",
      layout: device.createPipelineLayout({ bindGroupLayouts: [scene.casterLayout, scene.groupLayout] }),
      vertex: { module, entryPoint: "cast_vs", constants: constants[LAYER_TREE], buffers: vertexBuffers },
      fragment: { module, entryPoint: "cast_fs", targets: [] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil,
    });
  }

  copyCounts(encoder: GPUCommandEncoder, to: GPUBuffer, offset: number): void {
    encoder.copyBufferToBuffer(this.args, 0, to, offset, NEAR_COUNT_BYTES);
  }

  /** Trees among the instances of the draws in `words`; one that changes level is in both. */
  countTrees(words: Uint32Array): number {
    const { species } = this.library.loaded!;
    let trees = 0;
    for (let id = 0; id < species.length; id++) {
      if (species[id].layer !== LAYER_TREE) continue;
      trees += words[id * LEVELS * 5 + 1] + words[(id * LEVELS + 1) * 5 + 1];
    }
    return trees;
  }

  get gpuBytes(): number {
    let bytes = this.list.size + this.bases.size + this.args.size + this.counts.size + this.bins.size;
    for (const jobs of this.jobs) bytes += jobs.buffer.size;
    return bytes;
  }

  /**
   * Sorts the instances of the cells in reach. The layers' offsets from the
   * camera must already be current.
   */
  update(encoder: GPUCommandEncoder, right: Vec3, up: Vec3, forward: Vec3, tanX: number, tanY: number): void {
    this.collect();
    const { cameraData } = this;
    cameraData.set(right, 0);
    cameraData[3] = tanX;
    cameraData.set(up, 4);
    cameraData[7] = tanY;
    cameraData.set(forward, 8);
    cameraData[11] = CAST_REACH;
    this.camera.write(this.cameraWords);

    encoder.clearBuffer(this.counts);
    const pass = encoder.beginComputePass({ label: "plant culling" });
    pass.setBindGroup(0, this.shared);
    const sort = (pipelines: GPUComputePipeline[]): void => {
      for (let i = 0; i < this.layers.length; i++) {
        if (this.jobCount[i] === 0) continue;
        pass.setPipeline(pipelines[i]);
        pass.setBindGroup(1, this.cullGroups[i]);
        pass.dispatchWorkgroups(Math.ceil(this.jobSize[i] / 64), this.jobCount[i]);
      }
    };
    sort(this.countPipelines);
    pass.setPipeline(this.layoutPipeline);
    pass.setBindGroup(1, this.cullGroups[0]);
    pass.dispatchWorkgroups(1);
    sort(this.fillPipelines);
    pass.end();
  }

  /** Lists the cells with meshes in reach, and notes which species and levels they may need. */
  private collect(): void {
    const { present, library } = this;
    const { near, middle } = library;
    present.fill(0);
    // Trees farther than this have no mesh and cast none.
    let treeReach = CAST_REACH;
    for (let id = 0; id < middle.length; id++) treeReach = Math.max(treeReach, 1.1 * middle[id]);
    for (let i = 0; i < this.layers.length; i++) {
      const layer = this.layers[i];
      const { spec, offsets } = layer;
      const trees = i === LAYER_TREE;
      const data = this.jobData[i];
      let jobs = 0, size = 0;
      // Trees behind the camera still cast shadows into view.
      const count = trees ? layer.highWater : layer.visibleCount;
      for (let n = 0; n < count; n++) {
        const slot = trees ? n : layer.visible[n];
        const cell = layer.slots[slot];
        if (!cell) continue;
        const x = offsets[3 * slot], y = offsets[3 * slot + 1], z = offsets[3 * slot + 2];
        // Not Math.hypot, which is many times slower and runs here for every cell.
        const distance = Math.sqrt(x * x + y * y + z * z);
        const from = Math.max(distance - cell.radius, 0), to = distance + cell.radius;
        if (trees && from >= treeReach) continue;
        let used = false;
        for (const id of cell.species) {
          let bits = 0;
          if (from < 1.1 * near[id]) bits |= 1;
          if (to > 0.9 * near[id] && from < 1.1 * middle[id]) bits |= 2;
          if (trees && from < CAST_REACH) bits |= 4;
          present[id] |= bits;
          used ||= bits !== 0;
        }
        if (!used) continue;
        // Thinned grass shows a prefix by rank; the nearest point of the cell bounds it.
        const keep = i === LAYER_GRASS ? Math.min(1, Math.max(spec.thinMin, spec.thinNear / from) * 1.25) : 1;
        const shown = cell.ranks[Math.ceil(keep * RANK_BUCKETS)];
        if (shown === 0) continue;
        data[jobs * 2] = slot;
        data[jobs * 2 + 1] = shown;
        jobs++;
        size = Math.max(size, shown);
      }
      this.jobCount[i] = jobs;
      this.jobSize[i] = size;
      this.jobs[i].write(data, jobs * 2);
    }
  }

  draw(pass: GPURenderPassEncoder, groups: readonly GPUBindGroup[]): void {
    this.bind(pass);
    const { species } = this.library.loaded!;
    const lined = wire.plants;
    if (lined !== this.lined) this.line(lined);
    if (lined) pass.setIndexBuffer(lineIndices(this.device, this.library.loaded!.indices!, "uint16"), "uint32");
    const pipelines = lined ? (this.wires ??= this.makeWires()) : this.meshPipelines;
    for (let layer = 0; layer < this.layers.length; layer++) {
      pass.setPipeline(pipelines[layer]);
      pass.setBindGroup(1, groups[layer]);
      for (let id = 0; id < species.length; id++) {
        if (species[id].layer !== layer) continue;
        for (let level = 0; level < 2; level++) {
          if (this.present[id] & (1 << level)) this.drawBin(pass, id * LEVELS + level);
        }
      }
    }
  }

  /** Sets the draws of the two levels that are seen to lines, or back; the shadows' level keeps its triangles. */
  private line(lined: boolean): void {
    this.lined = lined;
    const times = lined ? 2 : 1;
    this.library.loaded!.species.forEach((model, id) => {
      for (let level = 0; level < 2; level++) {
        const mesh = model.meshes[level];
        const at = (id * LEVELS + level) * 20;
        this.device.queue.writeBuffer(this.args, at, Uint32Array.of(times * mesh.indexCount));
        this.device.queue.writeBuffer(this.args, at + 8, Uint32Array.of(times * mesh.firstIndex));
      }
    });
  }

  /** Shadows of the near trees; the other cascades take all trees from their views. */
  drawShadow(pass: GPURenderPassEncoder, cascade: ShadowCascade, groups: readonly GPUBindGroup[]): void {
    this.bind(pass);
    pass.setPipeline(this.castPipeline);
    pass.setBindGroup(0, cascade.bindGroup);
    pass.setBindGroup(1, groups[LAYER_TREE]);
    for (let id = 0; id < this.library.loaded!.species.length; id++) {
      if (this.present[id] & 4) this.drawBin(pass, id * LEVELS + 2);
    }
  }

  private bind(pass: GPURenderPassEncoder): void {
    const { vertices, indices } = this.library.loaded as Loaded;
    pass.setVertexBuffer(0, vertices);
    pass.setIndexBuffer(indices, "uint16");
  }

  private drawBin(pass: GPURenderPassEncoder, bin: number): void {
    pass.setVertexBuffer(1, this.bins, bin * 4);
    pass.drawIndexedIndirect(this.args, bin * 20);
  }
}
