/**
 * The baked views of distant plants. Trees have depth and colour views in a
 * limited number of slots, given to the species present around the camera;
 * shrubs have small colour views, one layer per species. A layer holds all the
 * views of one species in a square grid, baked over a few frames.
 */
import bakeWgsl from "./bake.wgsl" with { type: "text" };
import type { SpeciesModel } from "./flora-worker.ts";
import type { Library } from "./library.ts";
import { LAYER_SHRUB, LAYER_TREE } from "./place.ts";
import {
  DEPTH_SIZE, GRID, SHRUB_COLOR_SIZE, TREE_COLOR_SIZE, TREE_SLOTS, VERTEX_STRIDE, VIEW_AXES, VIEW_WGSL, VIEWS,
} from "./shared.ts";

/** Rows of a tree's views baked per frame, so that no frame stalls. */
const TREE_ROWS = 1;
/** Samples per side of a tree's render target for each depth texel. */
const SUPERSAMPLE = 2;
const TARGET = DEPTH_SIZE * SUPERSAMPLE;
/** A species takes the views of one that stays at least this much farther away, metres. */
const SWAP_MARGIN = 300;

interface Atlas {
  readonly texture: GPUTexture;
  /** Texels per view. */
  readonly size: number;
}

/** The species whose views are being baked. It gets them once all are done. */
interface Job {
  readonly id: number;
  readonly model: SpeciesModel;
  /** Its tree slot or shrub layer. */
  readonly layer: number;
  /** How near it was when asked for, metres. */
  readonly distance: number;
  /** The next row of views; GRID when only the mipmaps are left. */
  row: number;
}

export class Views {
  readonly treeDepth: Atlas;
  readonly treeColor: Atlas;
  shrubColor: Atlas;

  /** Species in each tree slot, the frame it was last present and how near it then came. */
  private readonly slots = new Int16Array(TREE_SLOTS).fill(-1);
  private readonly used = new Float64Array(TREE_SLOTS);
  private readonly near = new Float64Array(TREE_SLOTS);
  private readonly slotOf = new Int16Array(256).fill(-1);
  /** For a tree without views, the species whose views it borrows. */
  private readonly borrows = new Int16Array(256).fill(-1);
  private readonly shrubLayer = new Int16Array(256).fill(-1);
  private readonly shrubBaked = new Uint8Array(256);
  private job: Job | null = null;
  private frame = 0;
  /** The nearest species found without views this frame. */
  private wanted = -1;
  private wantedDistance = Infinity;

  private readonly targets: GPUTextureView[];
  private readonly viewBuffer: GPUBuffer;
  private readonly boundsBuffer: GPUBuffer;
  private readonly rowBuffers: GPUBuffer[];
  private baker: {
    near: GPURenderPipeline;
    far: GPURenderPipeline;
    groups: GPUBindGroup[];
    depth: GPUComputePipeline;
    treeColor: GPUComputePipeline;
    shrubColor: GPUComputePipeline;
    mip: GPUComputePipeline;
  } | null = null;

  constructor(private readonly device: GPUDevice, private readonly library: Library) {
    this.treeDepth = this.atlas("tree depth views", DEPTH_SIZE, TREE_SLOTS);
    this.treeColor = this.atlas("tree colour views", TREE_COLOR_SIZE, TREE_SLOTS);
    this.shrubColor = this.atlas("shrub views", SHRUB_COLOR_SIZE, 1);
    this.targets = (["rgba8unorm", "rgba8unorm", "rgba8unorm", "depth32float"] as const).map((format) =>
      device.createTexture({
        label: "plant bake",
        size: [TARGET * GRID, TARGET],
        format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      }).createView());
    const uniform = (size: number): GPUBuffer => device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.viewBuffer = uniform(VIEWS * 48);
    const axes = new Float32Array(VIEWS * 12);
    VIEW_AXES.forEach(({ right, up, toEye }, view) => {
      axes.set(right, view * 12);
      axes.set(up, view * 12 + 4);
      axes.set(toEye, view * 12 + 8);
    });
    device.queue.writeBuffer(this.viewBuffer, 0, axes);
    this.boundsBuffer = uniform(16);
    this.rowBuffers = [DEPTH_SIZE, TREE_COLOR_SIZE, SHRUB_COLOR_SIZE].flatMap((size) =>
      Array.from({ length: GRID }, (_, row) => {
        const buffer = uniform(16);
        device.queue.writeBuffer(buffer, 0, new Uint32Array([row * size]));
        return buffer;
      }));
  }

  get gpuBytes(): number {
    let bytes = TARGET * GRID * TARGET * 16;
    for (const { texture } of [this.treeDepth, this.treeColor, this.shrubColor]) {
      bytes += Math.round((texture.width * texture.height * texture.depthOrArrayLayers * 4 * 4) / 3);
    }
    return bytes;
  }

  /** Views are on their way. */
  get baking(): boolean {
    return this.job !== null;
  }

  /** Call once when the flora has loaded; the shrub views then have their final size. */
  prepare(species: readonly SpeciesModel[]): void {
    let shrubs = 0;
    species.forEach((model, id) => {
      if (model.layer === LAYER_SHRUB) this.shrubLayer[id] = shrubs++;
    });
    this.shrubColor.texture.destroy();
    this.shrubColor = this.atlas("shrub views", SHRUB_COLOR_SIZE, shrubs);
  }

  /** A species of trees or shrubs is around, `distance` metres away. */
  want(id: number, tree: boolean, distance: number): void {
    if (tree) {
      const slot = this.slotOf[id];
      if (slot >= 0) {
        this.near[slot] = this.used[slot] === this.frame ? Math.min(this.near[slot], distance) : distance;
        this.used[slot] = this.frame;
        return;
      }
      if (this.borrows[id] < 0) this.borrow(id);
    } else if (this.shrubBaked[id] || this.shrubLayer[id] < 0) {
      return;
    }
    if (distance < this.wantedDistance) {
      this.wanted = id;
      this.wantedDistance = distance;
    }
  }

  /** Carries on the bake under way, or starts that of the nearest species asked for since the last call. */
  update(encoder: GPUCommandEncoder): void {
    const id = this.wanted, distance = this.wantedDistance;
    this.wanted = -1;
    this.wantedDistance = Infinity;
    const last = this.frame++;
    if (this.job) this.advance(encoder, this.job);
    else if (id >= 0) this.begin(id, distance, last);
  }

  /** Makes room for a species' views and takes them away from whoever had it, before any is overwritten. */
  private begin(id: number, distance: number, last: number): void {
    const { species } = this.library.loaded!;
    const model = species[id];
    let layer = this.shrubLayer[id];
    if (model.layer !== LAYER_TREE) {
      this.shrubBaked[id] = 1;
    } else {
      layer = this.freeSlot(last, distance);
      if (layer < 0) return;
      const evicted = this.slots[layer];
      if (evicted >= 0) {
        this.slots[layer] = -1;
        this.slotOf[evicted] = -1;
        this.library.setSlot(evicted, -1);
        // Those that borrowed the evicted views, and their owner, look elsewhere.
        for (let other = 0; other < species.length; other++) {
          if (other === evicted || this.borrows[other] === evicted) this.borrow(other);
        }
      }
    }
    // One species is baked at a time, so this write is in effect for all of its passes.
    this.device.queue.writeBuffer(this.boundsBuffer, 0, new Float32Array([0, model.centre, 0, model.radius]));
    this.job = { id, model, layer, distance, row: 0 };
  }

  private advance(encoder: GPUCommandEncoder, job: Job): void {
    const { id, model, layer } = job;
    const tree = model.layer === LAYER_TREE;
    if (job.row < GRID) {
      const end = tree ? Math.min(job.row + TREE_ROWS, GRID) : GRID;
      while (job.row < end) this.bakeRow(encoder, model, layer, job.row++);
      return;
    }
    this.mipmap(encoder, layer, tree);
    if (tree) {
      this.slots[layer] = id;
      this.slotOf[id] = layer;
      this.used[layer] = this.frame;
      this.near[layer] = job.distance;
      this.borrows[id] = -1;
    }
    this.library.setSlot(id, layer);
    this.job = null;
  }

  /**
   * The slot unused for longest, but none that was in use in frame `last`. When
   * all were, the one whose species is farthest, if well beyond `distance`.
   */
  private freeSlot(last: number, distance: number): number {
    let slot = -1, oldest = last, farthest = distance + SWAP_MARGIN;
    for (let s = 0; s < TREE_SLOTS; s++) {
      const used = this.slots[s] < 0 ? -1 : this.used[s];
      if (used < oldest) {
        slot = s;
        oldest = used;
      }
    }
    if (slot >= 0) return slot;
    for (let s = 0; s < TREE_SLOTS; s++) {
      if (this.near[s] > farthest) {
        slot = s;
        farthest = this.near[s];
      }
    }
    return slot;
  }

  /** Gives a tree without views those of the resident species most like it, if any. */
  private borrow(id: number): void {
    const { species } = this.library.loaded!;
    const own = species[id];
    let from = -1, best = Infinity;
    for (const other of this.slots) {
      if (other < 0 || other === id) continue;
      const { height, reach, tint } = species[other];
      // Size, then slenderness of the crown, then colour.
      const unlike = Math.abs(Math.log(height / own.height))
        + Math.abs(Math.log((height * own.reach) / (reach * own.height)))
        + 8 * Math.hypot(tint[0] - own.tint[0], tint[1] - own.tint[1], tint[2] - own.tint[2]);
      if (unlike < best) {
        from = other;
        best = unlike;
      }
    }
    this.borrows[id] = from;
    if (from >= 0) this.library.setSlot(id, this.slotOf[from], from);
  }

  private atlas(label: string, size: number, layers: number): Atlas {
    const texture = this.device.createTexture({
      label,
      size: [size * GRID, size * GRID, layers],
      format: "rgba8unorm",
      // Down to one texel per view.
      mipLevelCount: Math.log2(size) + 1,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    return { texture, size };
  }

  private createBaker(): NonNullable<Views["baker"]> {
    const { device } = this;
    const { atlas } = this.library.loaded!;
    const module = device.createShaderModule({ label: "plant bake", code: `${VIEW_WGSL}\n${bakeWgsl}` });
    const pipeline = (fragment: string, targets: number, depthCompare: GPUCompareFunction): GPURenderPipeline =>
      device.createRenderPipeline({
        layout: "auto",
        vertex: {
          module,
          entryPoint: "vs",
          buffers: [{
            arrayStride: VERTEX_STRIDE,
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float16x4" },
              { shaderLocation: 1, offset: 8, format: "float16x2" },
              { shaderLocation: 3, offset: 16, format: "unorm8x4" },
            ],
          }],
        },
        fragment: { module, entryPoint: fragment, targets: Array.from({ length: targets }, () => ({ format: "rgba8unorm" as const })) },
        primitive: { topology: "triangle-list", cullMode: "none" },
        depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare },
      });
    const near = pipeline("fs_near", 2, "less"), far = pipeline("fs_far", 1, "greater");
    const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" });
    const groups = [near, far].map((p) => device.createBindGroup({
      layout: p.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.viewBuffer } },
        { binding: 1, resource: { buffer: this.boundsBuffer } },
        { binding: 2, resource: atlas.createView() },
        { binding: 3, resource: sampler },
      ],
    }));
    // Each entry point uses its own set of bindings, so each has its own automatic layout.
    const compute = (entryPoint: string, SAMPLES?: number): GPUComputePipeline =>
      device.createComputePipeline({ layout: "auto", compute: { module, entryPoint, constants: SAMPLES ? { SAMPLES } : {} } });
    return {
      near,
      far,
      groups,
      depth: compute("resolve_depth", SUPERSAMPLE),
      treeColor: compute("resolve_color", TARGET / TREE_COLOR_SIZE),
      shrubColor: compute("resolve_color", SUPERSAMPLE),
      mip: compute("mip"),
    };
  }

  private bakeRow(encoder: GPUCommandEncoder, model: SpeciesModel, layer: number, row: number): void {
    const { device } = this;
    const loaded = this.library.loaded!;
    const baker = this.baker ??= this.createBaker();
    const tree = model.layer === LAYER_TREE;
    const size = tree ? TARGET : SHRUB_COLOR_SIZE * SUPERSAMPLE;
    const [near, nearColor, far, depth] = this.targets;
    const mesh = model.meshes[0];

    const resolve = (pipeline: GPUComputePipeline, atlas: Atlas, source: GPUBindGroupEntry[], sizeAt: number): void => {
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [] }));
      pass.setBindGroup(1, device.createBindGroup({
        layout: pipeline.getBindGroupLayout(1),
        entries: [
          ...source,
          { binding: 3, resource: atlas.texture.createView({ dimension: "2d-array", baseMipLevel: 0, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 }) },
          { binding: 4, resource: { buffer: this.rowBuffers[sizeAt * GRID + row] } },
        ],
      }));
      pass.dispatchWorkgroups((atlas.size * GRID) / 8, atlas.size / 8);
      pass.end();
    };

    for (const [pipeline, group, targets, clear] of [
      [baker.near, baker.groups[0], [near, nearColor], 1],
      [baker.far, baker.groups[1], [far], 0],
    ] as const) {
      if (!tree && pipeline === baker.far) continue;
      const pass = encoder.beginRenderPass({
        colorAttachments: targets.map((view) => ({ view, loadOp: "clear" as const, storeOp: "store" as const })),
        depthStencilAttachment: { view: depth, depthClearValue: clear, depthLoadOp: "clear", depthStoreOp: "discard" },
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.setVertexBuffer(0, loaded.vertices);
      pass.setIndexBuffer(loaded.indices, "uint16");
      for (let column = 0; column < GRID; column++) {
        pass.setViewport(column * size, 0, size, size, 0, 1);
        pass.drawIndexed(mesh.indexCount, 1, mesh.firstIndex, mesh.baseVertex, row * GRID + column);
      }
      pass.end();
    }
    if (tree) resolve(baker.depth, this.treeDepth, [{ binding: 0, resource: near }, { binding: 1, resource: far }], 0);
    const color = tree ? this.treeColor : this.shrubColor;
    resolve(tree ? baker.treeColor : baker.shrubColor, color, [{ binding: 2, resource: nearColor }], tree ? 1 : 2);
  }

  private mipmap(encoder: GPUCommandEncoder, layer: number, tree: boolean): void {
    const { device } = this;
    const baker = this.baker!;
    const pass = encoder.beginComputePass();
    pass.setPipeline(baker.mip);
    pass.setBindGroup(0, device.createBindGroup({ layout: baker.mip.getBindGroupLayout(0), entries: [] }));
    pass.setBindGroup(1, device.createBindGroup({ layout: baker.mip.getBindGroupLayout(1), entries: [] }));
    for (const { texture } of tree ? [this.treeDepth, this.treeColor] : [this.shrubColor]) {
      for (let level = 1; level < texture.mipLevelCount; level++) {
        const view = (baseMipLevel: number): GPUTextureView =>
          texture.createView({ dimension: "2d-array", baseMipLevel, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 });
        pass.setBindGroup(2, device.createBindGroup({
          layout: baker.mip.getBindGroupLayout(2),
          entries: [{ binding: 0, resource: view(level - 1) }, { binding: 1, resource: view(level) }],
        }));
        const groups = Math.ceil((texture.width >> level) / 8);
        pass.dispatchWorkgroups(groups, groups);
      }
    }
    pass.end();
  }
}
