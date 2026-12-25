import marker from "./gpu-timer.wgsl" with { type: "text" };

const BUFFERS = 4;
const BYTES = 16;

/**
 * Times a frame's GPU work. Each frame: begin(encoder), record passes with `endWrites` as the
 * last render pass's timestampWrites, resolve(encoder), submit, collect().
 * `ms` lags by a few frames and stays null without the timestamp-query feature.
 */
export class GpuTimer {
  ms: number | null = null;
  /**
   * The end time has to come from the last pass itself: Apple GPUs overlap passes that share
   * no resources, so a separate marker pass can finish before the rendering does.
   */
  readonly endWrites: GPURenderPassTimestampWrites | undefined;
  private readonly timing;
  private readonly free: GPUBuffer[] = [];
  private pending: GPUBuffer | null = null;

  constructor(device: GPUDevice) {
    if (!device.features.has("timestamp-query")) return;
    const querySet = device.createQuerySet({ type: "timestamp", count: 2 });
    // Metal records no timestamp for an empty pass, so the start marker dispatches a trivial shader.
    const pipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: marker }) },
    });
    const sink = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE });
    this.timing = {
      querySet,
      pipeline,
      bindGroup: device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: sink } }],
      }),
      start: { timestampWrites: { querySet, beginningOfPassWriteIndex: 0 } },
      resolve: device.createBuffer({ size: BYTES, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
    };
    this.endWrites = { querySet, endOfPassWriteIndex: 1 };
    for (let i = 0; i < BUFFERS; i++) {
      this.free.push(device.createBuffer({ size: BYTES, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
    }
  }

  begin(encoder: GPUCommandEncoder): void {
    if (!this.timing) return;
    const pass = encoder.beginComputePass(this.timing.start);
    pass.setPipeline(this.timing.pipeline);
    pass.setBindGroup(0, this.timing.bindGroup);
    pass.dispatchWorkgroups(1);
    pass.end();
  }

  resolve(encoder: GPUCommandEncoder): void {
    if (!this.timing) return;
    // All buffers in flight: skip this frame's measurement rather than wait.
    this.pending = this.free.pop() ?? null;
    if (!this.pending) return;
    encoder.resolveQuerySet(this.timing.querySet, 0, 2, this.timing.resolve, 0);
    encoder.copyBufferToBuffer(this.timing.resolve, 0, this.pending, 0, BYTES);
  }

  collect(): void {
    const buffer = this.pending;
    if (!buffer) return;
    this.pending = null;
    buffer.mapAsync(GPUMapMode.READ).then(
      () => {
        const [start, stop] = new BigUint64Array(buffer.getMappedRange());
        if (stop > start) this.ms = Number(stop - start) / 1e6;
        buffer.unmap();
        this.free.push(buffer);
      },
      // Mapping fails only when the device is lost, which is reported elsewhere.
      () => {},
    );
  }
}
