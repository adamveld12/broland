/**
 * Chooses the trees to draw, one by one, on the GPU: a compute pass turns the
 * cells in view into one list of instances and a few indirect draws.
 */
import type { Vec3 } from "../contracts.ts";
import { Mirror } from "../upload.ts";
import type { Layer } from "./layer.ts";
import { COMMON_WGSL, type Library } from "./library.ts";
import shader from "./select.wgsl" with { type: "text" };

/**
 * Entries of each segment of the list: the trees for the full shader, then the
 * small ones in rings outwards. Trees beyond a segment's room are not drawn.
 */
const ROOM = [1 << 17, 1 << 17, 3 << 16, 1 << 18];
const START = ROOM.map((_, i) => ROOM.slice(0, i).reduce((sum, n) => sum + n, 0));
export const SEGMENTS = ROOM.length;
export const SELECT_COUNT_BYTES = SEGMENTS * 16;

export class Select {
  private readonly list: GPUBuffer;
  private readonly args: GPUBuffer;
  private readonly counts: GPUBuffer;
  private readonly camera: Mirror;
  private readonly cameraData = new Float32Array(20);
  private readonly cameraWords = new Uint32Array(this.cameraData.buffer);
  private readonly jobs: Mirror;
  private readonly jobData: Uint32Array<ArrayBuffer>;
  private jobCount = 0;
  private jobSize = 0;
  private readonly pick: GPUComputePipeline;
  private readonly finish: GPUComputePipeline;
  private readonly shared: GPUBindGroup;
  private readonly cells: GPUBindGroup;

  constructor(device: GPUDevice, library: Library, layer: Layer) {
    const buffer = (label: string, size: number, usage: number): GPUBuffer => device.createBuffer({ label, size, usage });
    this.list = buffer("tree list", (START[SEGMENTS - 1] + ROOM[SEGMENTS - 1]) * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX);
    this.args = buffer("tree draws", SEGMENTS * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC);
    device.queue.writeBuffer(this.args, 0, Uint32Array.from({ length: SEGMENTS * 4 }, (_, i) => (i % 4 === 0 ? 4 : 0)));
    this.counts = buffer("tree counts", SEGMENTS * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.camera = new Mirror(device, buffer("tree selection", this.cameraData.byteLength, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST));
    this.cameraWords.set(START, 12);
    this.cameraWords.set(ROOM, 16);
    this.jobData = new Uint32Array(layer.spec.slots * 2);
    this.jobs = new Mirror(device, buffer("tree cells in view", this.jobData.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST));

    const layoutOf = (types: GPUBufferBindingType[], first: number): GPUBindGroupLayout => device.createBindGroupLayout({
      entries: types.map((type, i) => ({ binding: first + i, visibility: GPUShaderStage.COMPUTE, buffer: { type } })),
    });
    const sharedLayout = layoutOf(["uniform", "storage", "storage", "storage"], 0);
    const cellLayout = layoutOf(["read-only-storage", "uniform", "read-only-storage", "read-only-storage"], 0);
    this.shared = device.createBindGroup({
      layout: sharedLayout,
      entries: [this.camera.buffer, this.counts, this.list, this.args].map((b, binding) => ({ binding, resource: { buffer: b } })),
    });
    this.cells = device.createBindGroup({
      layout: cellLayout,
      entries: [layer.cells.buffer, library.table, layer.instances, this.jobs.buffer].map((b, binding) => ({ binding, resource: { buffer: b } })),
    });
    const module = device.createShaderModule({ label: "tree selection", code: `${COMMON_WGSL}\n${shader}` });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [sharedLayout, cellLayout] });
    const pipeline = (entryPoint: string, constants: Record<string, number>): GPUComputePipeline =>
      device.createComputePipeline({ label: "tree selection", layout, compute: { module, entryPoint, constants } });
    this.pick = pipeline("pick", { CAPACITY: layer.spec.capacity });
    this.finish = pipeline("finish", {});
  }

  get gpuBytes(): number {
    return this.list.size + this.args.size + this.counts.size + this.camera.buffer.size + this.jobs.buffer.size;
  }

  copyCounts(encoder: GPUCommandEncoder, to: GPUBuffer, offset: number): void {
    encoder.copyBufferToBuffer(this.args, 0, to, offset, SELECT_COUNT_BYTES);
  }

  countTrees(words: Uint32Array): number {
    let trees = 0;
    for (let segment = 0; segment < SEGMENTS; segment++) trees += words[segment * 4 + 1];
    return trees;
  }

  /** Empties the list of cells to choose from. */
  clear(): void {
    this.jobCount = this.jobSize = 0;
  }

  /** A cell slot with trees that may show, and how many it holds. */
  add(slot: number, trees: number): void {
    this.jobData[this.jobCount * 2] = slot;
    this.jobData[this.jobCount * 2 + 1] = trees;
    this.jobCount++;
    this.jobSize = Math.max(this.jobSize, trees);
  }

  /** Records the pass for this frame's draws. `pixel` is the angle a pixel covers. */
  update(encoder: GPUCommandEncoder, right: Vec3, up: Vec3, forward: Vec3, tanX: number, tanY: number, pixel: number): void {
    const { cameraData } = this;
    cameraData.set(right, 0);
    cameraData[3] = tanX;
    cameraData.set(up, 4);
    cameraData[7] = tanY;
    cameraData.set(forward, 8);
    cameraData[11] = pixel;
    this.camera.write(this.cameraWords);
    this.jobs.write(this.jobData, this.jobCount * 2);

    encoder.clearBuffer(this.counts);
    const pass = encoder.beginComputePass({ label: "tree selection" });
    pass.setBindGroup(0, this.shared);
    pass.setBindGroup(1, this.cells);
    if (this.jobCount > 0) {
      pass.setPipeline(this.pick);
      pass.dispatchWorkgroups(Math.ceil(this.jobSize / 64), this.jobCount);
    }
    pass.setPipeline(this.finish);
    pass.dispatchWorkgroups(1);
    pass.end();
  }

  /** Draws one segment's trees as quads; their instance numbers are vertex buffer 0. */
  draw(pass: GPURenderPassEncoder, segment: number): void {
    pass.setVertexBuffer(0, this.list, START[segment] * 4, ROOM[segment] * 4);
    pass.drawIndirect(this.args, segment * 16);
  }
}
