/**
 * The main thread's side of the flora: receives it from its worker, uploads it
 * over a few frames and keeps the species table the shaders read.
 */
import { startWorker } from "../shell/worker.ts";
import { createAtlas, type AtlasTexture } from "../flora/upload.ts";
import commonShader from "./common.wgsl" with { type: "text" };
import type { Flora, SpeciesModel } from "./flora-worker.ts";
import { LAYER_SHRUB, LAYER_TREE } from "./place.ts";
import { TREE_SLOTS, VIEW_AXES, VIEW_WGSL, VIEWS } from "./shared.ts";

/** common.wgsl with the view sizes it and tree.wgsl are written against. */
export const COMMON_WGSL = `${VIEW_WGSL}\n${commonShader}`;
/** Room in the species table; ids are one byte and `Flora` in common.wgsl matches. */
export const MAX_SPECIES = 192;
const SPECIES_FLOATS = 12;
const BASIS_AT = MAX_SPECIES * SPECIES_FLOATS;
const EXTENTS_AT = BASIS_AT + VIEWS * 8;
const TABLE_FLOATS = EXTENTS_AT + TREE_SLOTS * VIEWS * 4;
const TILES_PER_FRAME = 6;
const BYTES_PER_FRAME = 1 << 20;

export interface Loaded {
  readonly species: readonly SpeciesModel[];
  readonly vertices: GPUBuffer;
  readonly indices: GPUBuffer;
  readonly atlas: GPUTexture;
}

export class Library {
  /** `Flora` of common.wgsl. */
  readonly table: GPUBuffer;
  /** Set once everything is uploaded. */
  loaded: Loaded | null = null;
  /** The flora will never arrive. */
  failed = false;
  /** Distances at which each species goes from near to middle detail, and from there on. */
  readonly near = new Float32Array(MAX_SPECIES);
  readonly middle = new Float32Array(MAX_SPECIES);

  private readonly data = new Float32Array(TABLE_FLOATS);
  private flora: Flora | null = null;
  /** Share of the flora the worker has built. */
  private built = 0;
  private atlas: AtlasTexture | null = null;
  private vertices: GPUBuffer | null = null;
  private indices: GPUBuffer | null = null;
  private tile = 0;
  private byte = 0;
  private readonly worker = startWorker(FLORA_WORKER_URL);

  constructor(private readonly device: GPUDevice) {
    this.table = device.createBuffer({ label: "species", size: TABLE_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    VIEW_AXES.forEach(({ right, toEye }, view) => {
      this.data.set(right, BASIS_AT + view * 8);
      this.data.set(toEye, BASIS_AT + view * 8 + 4);
    });
    const { worker } = this;
    worker.onmessage = ({ data }: MessageEvent<Flora | number>) => {
      if (typeof data === "number") {
        this.built = data;
        return;
      }
      this.flora = data;
      worker.terminate();
    };
    worker.onerror = (event) => {
      event.preventDefault();
      this.failed = true;
      console.error(`Plants are off: ${FLORA_WORKER_URL} failed. ${event.message ?? "It could not be loaded."}`);
    };
  }

  destroy(): void {
    this.worker.terminate();
  }

  /** Share of the way to `loaded`; most of it is the worker's. */
  get progress(): number {
    if (this.loaded) return 1;
    return 0.8 * (this.flora ? 1 : this.built) + (this.atlas ? 0.2 * Math.min(this.tile / this.atlas.layers, 1) : 0);
  }

  get gpuBytes(): number {
    let bytes = this.table.size;
    if (this.loaded) {
      const { atlas, vertices, indices } = this.loaded;
      bytes += vertices.size + indices.size + Math.round(atlas.width * atlas.height * atlas.depthOrArrayLayers * 4 * 4 / 3);
    }
    return bytes;
  }

  /**
   * Points a species at its views: a tree's slot with its extents, a shrub's
   * layer. A tree without views of its own borrows those of `from`, whose
   * shape it takes at its own height.
   */
  setSlot(id: number, slot: number, from = id): void {
    const { species, extents } = this.flora!;
    const { centre, radius, top } = species[from];
    const scale = species[id].height / species[from].height;
    this.data.set([centre * scale, radius * scale, top * scale, slot], id * SPECIES_FLOATS);
    this.write(id * SPECIES_FLOATS, 4);
    if (slot >= 0 && from === id && species[id].layer === LAYER_TREE) {
      const at = EXTENTS_AT + slot * VIEWS * 4;
      this.data.set(extents.subarray(id * VIEWS * 4, (id + 1) * VIEWS * 4), at);
      this.write(at, VIEWS * 4);
    }
  }

  /** Uploads a share of what has arrived. */
  update(): void {
    if (this.flora && !this.loaded) this.upload(this.flora);
  }

  private write(from: number, floats: number): void {
    this.device.queue.writeBuffer(this.table, from * 4, this.data, from, floats);
  }

  private upload(flora: Flora): void {
    const { device } = this;
    this.atlas ??= createAtlas(device, flora.atlas);
    this.vertices ??= device.createBuffer({ label: "plant vertices", size: flora.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.indices ??= device.createBuffer({ label: "plant indices", size: flora.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    if (this.tile < this.atlas.layers) {
      this.atlas.write(this.tile, TILES_PER_FRAME);
      this.tile += TILES_PER_FRAME;
      return;
    }
    const total = flora.vertices.byteLength + flora.indices.byteLength;
    if (this.byte < total) {
      const inVertices = this.byte < flora.vertices.byteLength;
      const buffer = inVertices ? this.vertices : this.indices;
      const source = inVertices ? flora.vertices : flora.indices.buffer;
      const at = inVertices ? this.byte : this.byte - flora.vertices.byteLength;
      const size = Math.min(BYTES_PER_FRAME, source.byteLength - at);
      device.queue.writeBuffer(buffer, at, source, at, size);
      this.byte += size;
      return;
    }
    flora.species.forEach((model, id) => {
      // Tall trees keep their meshes further.
      const tall = Math.min(Math.max(model.height / 14, 0.8), 1.6);
      this.near[id] = model.layer === LAYER_TREE ? 30 * tall : model.layer === LAYER_SHRUB ? 22 : 18;
      this.middle[id] = model.layer === LAYER_TREE ? 100 * tall : model.layer === LAYER_SHRUB ? 110 : 136;
      this.data.set(
        [model.centre, model.radius, model.top, -1, ...model.tint, model.flex, model.height, model.reach, this.near[id], this.middle[id]],
        id * SPECIES_FLOATS,
      );
    });
    this.write(0, TABLE_FLOATS);
    this.loaded = { species: flora.species, vertices: this.vertices, indices: this.indices, atlas: this.atlas.texture };
  }
}
