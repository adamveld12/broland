import { TILE_QUADS } from "../contracts.ts";
import boundsSource from "./bounds.wgsl" with { type: "text" };

interface Readback {
  readonly buffer: GPUBuffer;
  readonly keys: Float64Array;
  readonly slots: Uint32Array;
  count: number;
  state: "free" | "recorded" | "mapping";
}

/**
 * Reads each new tile's height range back a few frames after it is produced.
 * `apply` must ignore results for slots that have since been reused.
 */
export class BoundsReader {
  private readonly pipeline: GPUComputePipeline;
  private readonly bindGroup: GPUBindGroup;
  private readonly slotBuffer: GPUBuffer;
  private readonly result: GPUBuffer;
  private readonly pool: Readback[] = [];

  constructor(
    private readonly device: GPUDevice,
    height: GPUTextureView,
    private readonly batch: number,
    private readonly apply: (slot: number, key: number, min: number, max: number) => void,
  ) {
    const module = device.createShaderModule({ code: boundsSource.replaceAll("${QUADS}", String(TILE_QUADS)) });
    this.pipeline = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "main" } });
    this.slotBuffer = device.createBuffer({ size: batch * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.result = device.createBuffer({ size: batch * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    this.bindGroup = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: height },
        { binding: 1, resource: { buffer: this.slotBuffer } },
        { binding: 2, resource: { buffer: this.result } },
      ],
    });
  }

  get gpuBytes(): number {
    return this.slotBuffer.size + this.result.size * (1 + this.pool.length);
  }

  /** Maps what earlier frames recorded; call only after their encoders were submitted. */
  collect(): void {
    for (const readback of this.pool) {
      if (readback.state !== "recorded") continue;
      readback.state = "mapping";
      readback.buffer.mapAsync(GPUMapMode.READ).then(() => {
        const data = new Float32Array(readback.buffer.getMappedRange());
        for (let i = 0; i < readback.count; i++) {
          this.apply(readback.slots[i], readback.keys[i], data[2 * i], data[2 * i + 1]);
        }
        readback.buffer.unmap();
        readback.state = "free";
      }, () => { /* device lost: nothing left to cull */ });
    }
  }

  /** `count` is at most `batch`. */
  record(encoder: GPUCommandEncoder, slots: Uint32Array, keys: Float64Array, count: number): void {
    if (count === 0) return;
    const readback = this.pool.find((r) => r.state === "free") ?? this.createReadback();
    readback.slots.set(slots);
    readback.keys.set(keys);
    readback.count = count;
    readback.state = "recorded";
    this.device.queue.writeBuffer(this.slotBuffer, 0, slots as Uint32Array<ArrayBuffer>, 0, count);
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.dispatchWorkgroups(count);
    pass.end();
    encoder.copyBufferToBuffer(this.result, 0, readback.buffer, 0, count * 8);
  }

  private createReadback(): Readback {
    const readback: Readback = {
      buffer: this.device.createBuffer({ size: this.batch * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
      keys: new Float64Array(this.batch),
      slots: new Uint32Array(this.batch),
      count: 0,
      state: "free",
    };
    this.pool.push(readback);
    return readback;
  }
}
