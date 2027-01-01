/**
 * Where a frame's time goes, for the debug HUD: the CPU's between `stage` marks,
 * and the GPU's per pass from timestamps, each pass under the stage that began it.
 * Each frame: start(), stage(name) before each part, record(encoder) once there
 * is one, resolve(encoder, trees) before it is finished, collect() after the
 * submit, finish(). While off, every call returns at once and nothing is made.
 */

/** Passes of a sampled frame that are timed; the rest are left out. */
const PASSES = 256;
const STAGES = 64;
/** Two timestamps of eight bytes a pass. */
const STAMP_BYTES = PASSES * 16;
/** The GPU is read back on one frame in this many, so that the others are timed as a whole. */
const EVERY = 4;
/** Share of a new frame, and of a new GPU sample, in the shown mean. */
const CPU_SHARE = 0.1;
const GPU_SHARE = 0.25;

/** The trees drawn are chosen on the GPU, so their number is read back from it. */
export interface TreeCounts {
  readonly bytes: number;
  /** Records the copy of the draws' arguments; false when no trees are drawn yet. */
  copy(encoder: GPUCommandEncoder, to: GPUBuffer, offset: number): boolean;
  /** The trees in what `copy` put there. */
  count(words: Uint32Array): number;
}

interface Timing {
  readonly querySet: GPUQuerySet;
  readonly resolve: GPUBuffer;
  readonly writes: GPURenderPassTimestampWrites[];
  readonly compute: GPUComputePassDescriptor[];
}

export class Profiler {
  /** Stages in the order first seen, and per stage the mean ms a frame. */
  readonly names: string[] = [];
  readonly cpu = new Float64Array(STAGES);
  readonly gpu = new Float64Array(STAGES);
  /** Passes of each stage in the last GPU sample. */
  readonly passes = new Uint16Array(STAGES);
  /** Null until read back. */
  trees: number | null = null;
  /** Whether the GPU can time passes. */
  readonly timestamps: boolean;

  private active = false;
  private readonly spent = new Float64Array(STAGES);
  private readonly sample = new Float64Array(STAGES);
  private current = -1;
  private since = 0;
  private frame = 0;
  private timing: Timing | null = null;
  private readback: GPUBuffer | null = null;
  /** The readback buffer is on its way. */
  private busy = false;
  private sampled = false;
  private encoder: GPUCommandEncoder | null = null;
  private used = 0;
  private readonly owners = new Uint8Array(PASSES);
  private counted: TreeCounts | null = null;

  constructor(private readonly device: GPUDevice) {
    this.timestamps = device.features.has("timestamp-query");
  }

  get on(): boolean {
    return this.active;
  }

  set on(on: boolean) {
    this.active = on;
    this.cpu.fill(0);
    this.gpu.fill(0);
    this.passes.fill(0);
    this.trees = null;
    this.frame = 0;
    this.current = -1;
  }

  start(): void {
    if (!this.active) return;
    this.spent.fill(0);
    this.current = -1;
  }

  stage(name: string): void {
    if (!this.active) return;
    this.close();
    let at = this.names.indexOf(name);
    if (at < 0 && this.names.length < STAGES) at = this.names.push(name) - 1;
    this.current = at;
  }

  /** True when this frame's passes are timed one by one; the encoder then takes no other timestamps. */
  record(encoder: GPUCommandEncoder): boolean {
    this.sampled = this.active && !this.busy && this.frame++ % EVERY === 0;
    if (!this.sampled || !this.timestamps) return false;
    this.timing ??= this.create();
    this.encoder = encoder;
    this.used = 0;
    // On the instance, which is made anew every frame.
    encoder.beginRenderPass = this.beginRender;
    encoder.beginComputePass = this.beginCompute;
    return true;
  }

  resolve(encoder: GPUCommandEncoder, trees: TreeCounts | null): void {
    if (!this.sampled) return;
    const size = STAMP_BYTES + (trees?.bytes ?? 0);
    if (!this.readback || this.readback.size < size) {
      this.readback?.destroy();
      this.readback = this.device.createBuffer({ label: "profiler readback", size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    }
    const timing = this.encoder ? this.timing : null;
    if (timing && this.used > 0) {
      encoder.resolveQuerySet(timing.querySet, 0, 2 * this.used, timing.resolve, 0);
      encoder.copyBufferToBuffer(timing.resolve, 0, this.readback, 0, 16 * this.used);
    }
    this.counted = trees?.copy(encoder, this.readback, STAMP_BYTES) ? trees : null;
    if (!this.counted) this.trees = 0;
  }

  collect(): void {
    if (!this.sampled) return;
    this.sampled = false;
    const readback = this.readback!;
    const counted = this.counted, used = this.encoder ? this.used : 0;
    this.encoder = null;
    if (!counted && used === 0) return;
    this.busy = true;
    readback.mapAsync(GPUMapMode.READ).then(
      () => {
        const data = readback.getMappedRange();
        if (used > 0) this.add(new BigUint64Array(data, 0, 2 * used), used);
        if (counted) this.trees = counted.count(new Uint32Array(data, STAMP_BYTES, counted.bytes / 4));
        readback.unmap();
        this.busy = false;
      },
      // Mapping fails only when the device is lost, which is reported elsewhere.
      () => {},
    );
  }

  finish(): void {
    if (!this.active) return;
    this.close();
    this.current = -1;
    for (let i = 0; i < this.names.length; i++) this.cpu[i] += (this.spent[i] - this.cpu[i]) * CPU_SHARE;
  }

  private close(): void {
    const now = performance.now();
    if (this.current >= 0) this.spent[this.current] += now - this.since;
    this.since = now;
  }

  private add(stamps: BigUint64Array, used: number): void {
    const { sample, passes } = this;
    sample.fill(0);
    passes.fill(0);
    // Apple GPUs stamp a pass's start while earlier ones still run: counted whole, passes would add up to several frames.
    let ended = 0n;
    for (let i = 0; i < used; i++) {
      const start = stamps[2 * i], stop = stamps[2 * i + 1];
      const stage = this.owners[i];
      passes[stage]++;
      const from = start > ended ? start : ended;
      if (stop <= from) continue;
      sample[stage] += Number(stop - from) / 1e6;
      ended = stop;
    }
    for (let i = 0; i < this.names.length; i++) this.gpu[i] += (sample[i] - this.gpu[i]) * GPU_SHARE;
  }

  /** The place of the next pass's timestamps, -1 for one that is not timed. */
  private claim(taken: unknown): number {
    if (taken || this.current < 0 || this.used === PASSES) return -1;
    this.owners[this.used] = this.current;
    return this.used++;
  }

  private readonly beginRender = (descriptor: GPURenderPassDescriptor): GPURenderPassEncoder => {
    const at = this.claim(descriptor.timestampWrites);
    if (at < 0) return GPUCommandEncoder.prototype.beginRenderPass.call(this.encoder, descriptor);
    // Read at once, so the descriptor is left as it was.
    descriptor.timestampWrites = this.timing!.writes[at];
    const pass = GPUCommandEncoder.prototype.beginRenderPass.call(this.encoder, descriptor);
    descriptor.timestampWrites = undefined;
    return pass;
  };

  private readonly beginCompute = (descriptor?: GPUComputePassDescriptor): GPUComputePassEncoder => {
    const at = this.claim(descriptor?.timestampWrites);
    if (at < 0) return GPUCommandEncoder.prototype.beginComputePass.call(this.encoder, descriptor);
    if (!descriptor) return GPUCommandEncoder.prototype.beginComputePass.call(this.encoder, this.timing!.compute[at]);
    descriptor.timestampWrites = this.timing!.writes[at];
    const pass = GPUCommandEncoder.prototype.beginComputePass.call(this.encoder, descriptor);
    descriptor.timestampWrites = undefined;
    return pass;
  };

  private create(): Timing {
    const querySet = this.device.createQuerySet({ type: "timestamp", count: 2 * PASSES });
    const writes = Array.from({ length: PASSES }, (_, i) => ({ querySet, beginningOfPassWriteIndex: 2 * i, endOfPassWriteIndex: 2 * i + 1 }));
    return {
      querySet,
      writes,
      compute: writes.map((timestampWrites) => ({ timestampWrites })),
      resolve: this.device.createBuffer({ label: "profiler", size: STAMP_BYTES, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
    };
  }
}
