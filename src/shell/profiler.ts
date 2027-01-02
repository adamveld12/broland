/**
 * Where a frame's time goes, for the debug HUD: the CPU's between `stage` marks,
 * and the GPU's per pass from timestamps, each pass under the stage that began it.
 * Each frame: start(), stage(name) before each part, record(encoder) once there
 * is one, resolve(encoder, trees) before it is finished, collect() after the
 * submit, finish(). While off, every call returns at once and nothing is made.
 */

/** Every stage of a frame, in the order a frame runs them: the HUD's rows. "· " marks a draw within a pass. */
const FRAME_ORDER = [
  "frame setup", "world crossing", "simulation and game step", "camera", "loading around the camera",
  "weather", "ocean", "spray", "simulator compute", "wakes", "rivers update", "plants update", "roads and buildings update",
  "cities update", "aurora and meteors update", "tracks", "terrain update", "lightning", "shadows", "rocks and shadows", "cloud field", "wind", "precipitation",
  "rain and snow fall", "relief", "air and sky tables", "next world",
  "tree cover pass", "ground pass", "· city depth", "· terrain", "· roads", "· far cities", "· rocks", "· rivers",
  "sample pass", "· city buildings", "· plants", "· thin road parts", "· buildings", "· game's things", "· rivers over game", "· resolve samples",
  "depth resolve", "cursor distance", "ambient occlusion", "lightning on the scene", "aurora", "clouds",
  "aerial perspective", "cloud haze", "shaft march", "shaft blur", "sky composite", "· balls", "· meteors", "· spray", "· rain and snow",
  "lightning bolts", "game's transparent things", "orbit lines", "motion blur", "bloom", "tone map", "FXAA",
  "editor overlay", "submit and readback", "interface",
];

/** Seconds that the mean and the largest value are taken over. */
const SECONDS = 10;
/** Passes of a sampled frame that are timed; the rest are left out. */
const PASSES = 256;
const STAGES = 80;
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

/** Draws one part of a pass under the stage `name`. */
export type Part = (name: string, draw: (pass: GPURenderPassEncoder) => void) => void;

interface Timing {
  readonly querySet: GPUQuerySet;
  readonly resolve: GPUBuffer;
  readonly writes: GPURenderPassTimestampWrites[];
  readonly compute: GPUComputePassDescriptor[];
}

export class Profiler {
  /** Stages in frame order; one not in the list is added at the end. Per stage the smoothed ms a frame. */
  readonly names: string[] = [...FRAME_ORDER];
  readonly cpu = new Float64Array(STAGES);
  readonly gpu = new Float64Array(STAGES);
  /** Passes of each stage in the last GPU sample. */
  readonly passes = new Uint16Array(STAGES);
  /** Stages that ran since the HUD was opened. */
  readonly seen = new Uint8Array(STAGES);
  /** Over the last `SECONDS`, as `summarize` leaves them. */
  readonly cpuMean = new Float64Array(STAGES);
  readonly cpuMax = new Float64Array(STAGES);
  readonly gpuMean = new Float64Array(STAGES);
  readonly gpuMax = new Float64Array(STAGES);
  /** Passes of each stage timed in the last `SECONDS`. */
  readonly timed = new Uint32Array(STAGES);
  /** Wanted by the HUD's switch. */
  splitting = false;
  /** Null until read back. */
  trees: number | null = null;
  /** Whether the GPU can time passes. */
  readonly timestamps: boolean;

  private active = false;
  /** Sums and largest values of each second, `SECONDS` of them in a ring of `STAGES` each. */
  private readonly cpuSums = new Float64Array(STAGES * SECONDS);
  private readonly cpuTops = new Float64Array(STAGES * SECONDS);
  private readonly gpuSums = new Float64Array(STAGES * SECONDS);
  private readonly gpuTops = new Float64Array(STAGES * SECONDS);
  private readonly gpuPasses = new Uint32Array(STAGES * SECONDS);
  private readonly frames = new Uint32Array(SECONDS);
  private readonly samples = new Uint32Array(SECONDS);
  private second = 0;
  private secondBegan = 0;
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
    this.seen.fill(0);
    for (const ring of [this.cpuSums, this.cpuTops, this.gpuSums, this.gpuTops, this.gpuPasses, this.frames, this.samples]) ring.fill(0);
    this.secondBegan = performance.now();
  }

  /** Draws that share a pass are to have passes of their own, so that the GPU times each. */
  get split(): boolean {
    return this.active && this.splitting;
  }

  /**
   * Draws the parts that `body` gives into the pass `first`, and ends it. With `split`,
   * each part has a pass of its own from `again`, which keeps what is there.
   * `setup` binds what every part expects.
   */
  parts(first: GPURenderPassEncoder, again: () => GPURenderPassEncoder, setup: (pass: GPURenderPassEncoder) => void, body: (part: Part) => void): void {
    let pass = first;
    setup(pass);
    body((name, draw) => {
      this.stage(name);
      if (this.split) {
        pass.end();
        pass = again();
        setup(pass);
      }
      draw(pass);
    });
    pass.end();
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
    if (at >= 0) this.seen[at] = 1;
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
    if (this.since - this.secondBegan >= 1000) this.nextSecond();
    const row = this.second * STAGES;
    this.frames[this.second]++;
    for (let i = 0; i < this.names.length; i++) {
      const ms = this.spent[i];
      this.cpu[i] += (ms - this.cpu[i]) * CPU_SHARE;
      this.cpuSums[row + i] += ms;
      if (ms > this.cpuTops[row + i]) this.cpuTops[row + i] = ms;
    }
  }

  /** Fills the means, the largest values and `timed` from the last `SECONDS`. */
  summarize(): void {
    let frames = 0, samples = 0;
    for (let s = 0; s < SECONDS; s++) {
      frames += this.frames[s];
      samples += this.samples[s];
    }
    for (let i = 0; i < this.names.length; i++) {
      let cpu = 0, cpuTop = 0, gpu = 0, gpuTop = 0, passes = 0;
      for (let at = i; at < STAGES * SECONDS; at += STAGES) {
        cpu += this.cpuSums[at];
        cpuTop = Math.max(cpuTop, this.cpuTops[at]);
        gpu += this.gpuSums[at];
        gpuTop = Math.max(gpuTop, this.gpuTops[at]);
        passes += this.gpuPasses[at];
      }
      this.cpuMean[i] = frames ? cpu / frames : 0;
      this.cpuMax[i] = cpuTop;
      this.gpuMean[i] = samples ? gpu / samples : 0;
      this.gpuMax[i] = gpuTop;
      this.timed[i] = passes;
    }
  }

  private nextSecond(): void {
    this.secondBegan = this.since;
    const s = (this.second = (this.second + 1) % SECONDS);
    for (const ring of [this.cpuSums, this.cpuTops, this.gpuSums, this.gpuTops, this.gpuPasses]) ring.fill(0, s * STAGES, (s + 1) * STAGES);
    this.frames[s] = this.samples[s] = 0;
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
    const row = this.second * STAGES;
    this.samples[this.second]++;
    for (let i = 0; i < this.names.length; i++) {
      const ms = sample[i];
      this.gpu[i] += (ms - this.gpu[i]) * GPU_SHARE;
      this.gpuSums[row + i] += ms;
      if (ms > this.gpuTops[row + i]) this.gpuTops[row + i] = ms;
      this.gpuPasses[row + i] += passes[i];
    }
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
