/** The main thread's copy of one layer's resident cells. */
import { INSTANCE_STRIDE, type Cell, type LayerSpec } from "./place.ts";

/** Words per cell in the storage buffer; matches `Cell` in common.wgsl. */
export const CELL_WORDS = 12;

export class Layer {
  readonly instances: GPUBuffer;
  readonly cellBuffer: GPUBuffer;
  readonly cellData: Float32Array<ArrayBuffer>;
  readonly slots: (Cell | null)[];
  /** Slots that pass the frustum this frame, with their distance range. */
  readonly visible: Int32Array;
  readonly near: Float64Array;
  readonly far: Float64Array;
  visibleCount = 0;
  highWater = 0;

  constructor(device: GPUDevice, readonly spec: LayerSpec) {
    this.instances = device.createBuffer({
      label: "plant instances",
      size: spec.slots * spec.capacity * INSTANCE_STRIDE,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.cellData = new Float32Array(spec.slots * CELL_WORDS);
    this.cellBuffer = device.createBuffer({ label: "plant cells", size: this.cellData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.slots = new Array<Cell | null>(spec.slots).fill(null);
    this.visible = new Int32Array(spec.slots);
    this.near = new Float64Array(spec.slots);
    this.far = new Float64Array(spec.slots);
  }
}
