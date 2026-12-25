/** The main thread's copy of one layer's resident cells. */
import { Mirror } from "../upload.ts";
import { INSTANCE_STRIDE, type Cell, type LayerSpec } from "./place.ts";

/** Words before the cells in their storage buffer and per cell; match `Cells` and `Cell` in common.wgsl. */
export const HEADER_WORDS = 8, CELL_WORDS = 16;

export class Layer {
  readonly instances: GPUBuffer;
  readonly cells: Mirror;
  /** The buffer's header: the camera position, split, and the trees' range. */
  readonly header = new ArrayBuffer(HEADER_WORDS * 4);
  readonly headerInts = new Int32Array(this.header);
  readonly headerFloats = new Float32Array(this.header);
  readonly headerWords = new Uint32Array(this.header);
  /** Each cell's origin relative to the camera, x y z. */
  readonly offsets: Float32Array;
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
    this.offsets = new Float32Array(spec.slots * 3);
    this.cells = new Mirror(device, device.createBuffer({
      label: "plant cells",
      size: (HEADER_WORDS + spec.slots * CELL_WORDS) * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    }));
    this.slots = new Array<Cell | null>(spec.slots).fill(null);
    this.visible = new Int32Array(spec.slots);
    this.near = new Float64Array(spec.slots);
    this.far = new Float64Array(spec.slots);
  }
}
