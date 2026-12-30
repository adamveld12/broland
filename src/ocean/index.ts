import { bodyWgsl, gravityOf, type Body } from "../bodies/body.ts";
import type { HeightField, OceanSurface, Vec3, ViewState } from "../contracts.ts";
import type { Wind } from "../wind/index.ts";
import foamSource from "./foam.wgsl" with { type: "text" };
import heightSource from "./height.wgsl" with { type: "text" };
import mipsSource from "./mips.wgsl" with { type: "text" };
import simulateSource from "./simulate.wgsl" with { type: "text" };
import { bands, buildReference, CHOP, GRIDS, K_MIN, N, type Reference } from "./spectrum.ts";
import { leastSea, seaAt, TRAINS, type Sea, type SeaState, type SeaWeather, type WaveTrain } from "./state.ts";
import surfaceSource from "./surface.wgsl" with { type: "text" };
import variancesSource from "./variances.wgsl" with { type: "text" };
import { MAX_HULLS, Wake } from "./wake.ts";
import windMapSource from "./windmap.wgsl" with { type: "text" };

/** Layers the transforms fill, and those of the waves with foam.wgsl's two. */
const LAYERS = 5;
const WAVE_LAYERS = LAYERS + 2;
/** Texels along a face of the wind map, and frames between bakes of it. */
const MAP = 96;
const MAP_FRAMES = 30;
/** Seconds in which foam fades to 1/e, and its drift as a share of the wind. */
const FOAM_LIFE = 3.5;
const DRIFT = 0.02;
const LEVELS = Math.log2(N) + 1;
/** Side of the table of filtered slope variances. */
const VARIANCES = 10;
/** Seconds after which the shore wash repeats. */
const WASH_PERIOD = 1000;
/** Short of a longer peak, no wave holding a visible share of the sea is longer than this, metres. */
const SHORTEST_PEAK = 60;
/** Real seconds between looks at the weather, and to ease to what was found. */
const LOOK = 1;
const EASE = 4;
/** A clock moved this far in one frame (s), or a camera this far (m), is a jump. */
const TIME_JUMP = 1800;
const PLACE_JUMP = 20_000;
/** Milliseconds a frame spent on the sea state. */
const BUDGET = 1;
const PARAMS_BYTES = 192 + 16 * TRAINS;
const READBACKS = 3;
/** Above this the camera cannot be riding the waves. */
const RIDE_ALTITUDE = 100;
/** Metres from the camera within which a lake's waves move its surface (rivers/lakes.ts). */
export const LAKE_WAVE_RANGE = 600;

export class Ocean implements OceanSurface {
  readonly wgsl: string;
  /** Height of the camera over the level of the nearest lake, which may lie high above the sea; rivers set it. */
  lakeBelow = Infinity;
  readonly layout: GPUBindGroupLayout;
  /** Hulls in the water, their wakes and what keeps the sea out of them. */
  readonly wake: Wake;
  get bindGroup(): GPUBindGroup {
    return this.bound;
  }
  get gpuBytes(): number {
    return this.ownBytes + this.wake.gpuBytes;
  }
  /** The sea is to be drawn with the pipeline that knows of hulls (`ocean_WAKE`). */
  get hulls(): boolean {
    return this.wake.active;
  }
  heightAtCamera = 0;
  private bound!: GPUBindGroup;
  private readonly ownBytes: number;
  /**
   * The latest sea at the camera, which the surface eases towards over a few real seconds.
   * Null before the first frame and too high for any wave to be resolved.
   */
  get state(): SeaState | null {
    return this.sea?.state ?? null;
  }
  /** m/s of the wind under which a fully grown sea would break as much as the one at the camera; 0 without waves. */
  get breaking(): number {
    return this.sea ? this.eased.breaking : 0;
  }
  /** No wave rises or falls further than this from sea level, metres. */
  get maxHeight(): number {
    return this.params[24];
  }

  private sea: Sea | null = null;
  private pending: Generator<undefined, Sea> | null = null;
  private lookedAt = -Infinity;
  private lastTime = 0;
  private readonly lastPos: [number, number, number] = [0, 0, 0];
  /** Set when `sea` has not yet reached the GPU. */
  private fresh = false;
  /** As the surface has them now: standard deviation of height, longest peak, slope variance per grid. */
  private readonly eased = { deviation: 0, longest: SHORTEST_PEAK, slopes: [0], lift: 0, speed: 0, breaking: 0 };
  private readonly referenceSlopes: number;
  private readonly wanted = { deviation: 0, longest: SHORTEST_PEAK, slopes: [0], lift: 0, speed: 0, breaking: 0 };
  /** How far the foam has drifted, in sides of the first grid. */
  private readonly drift = [0, 0];
  private readonly foam: { pipeline: GPUComputePipeline; group: GPUBindGroup };
  private readonly windMap: { pipeline: GPUComputePipeline; group: GPUBindGroup };
  private mapAge = MAP_FRAMES;

  private readonly params = new Float32Array(PARAMS_BYTES / 4);
  private readonly paramsBuffer: GPUBuffer;
  private readonly below = new Float32Array(4);
  private readonly belowBuffer: GPUBuffer;
  private readonly heightBuffer: GPUBuffer;
  private readonly simulate;
  private readonly mips: { pipeline: GPUComputePipeline; groups: GPUBindGroup[] };
  private readonly probe: { pipeline: GPUComputePipeline; group: GPUBindGroup; empty: GPUBindGroup };
  private readonly free: GPUBuffer[] = [];
  private copied: GPUBuffer | null = null;
  /** False over land or high up, where readbacks still in flight no longer apply. */
  private riding = false;

  // Pattern frame, in 64-bit: the camera's vertical, the pattern x axis carried along its path,
  // and the pattern coordinate under the camera, in sides of each grid.
  private up: [number, number, number] | null = null;
  private axis: [number, number, number] = [0, 0, 0];
  private readonly anchors = GRIDS.map(() => [0, 0]);
  private washTime = 0;
  /** Simulation seconds not yet applied to the waves. */
  private elapsed = 0;
  private filled = false;

  /** `field` gives the fetch, the shade of land and the depth under the camera. */
  constructor(
    private readonly device: GPUDevice,
    private readonly body: Body,
    private readonly field: HeightField,
    private readonly wind: Wind,
    private readonly weather: SeaWeather,
  ) {
    const roughness = leastSea(body).bands.slopes.reduce((a, b) => a + b);
    this.wgsl = `const ocean_N = ${N};\nconst ocean_TRAINS = ${TRAINS};\nconst ocean_MAP = ${MAP}u;\nconst ocean_HULLS = ${MAX_HULLS};\nconst ocean_LEAST_ROUGHNESS = ${roughness};\nconst ocean_LAKE_RANGE = ${LAKE_WAVE_RANGE}.0;\n${surfaceSource}`;
    this.eased.slopes = bands(body, 5, 0.84).slopes;
    this.wanted.slopes = [...this.eased.slopes];
    const reference = buildReference(body);
    this.referenceSlopes = reference.slopeVariance;
    GRIDS.forEach((side, g) => this.params.set([0, 0, side, 0], 8 + 4 * g));

    const buffer = (size: number, usage: number) => device.createBuffer({ size, usage });
    this.paramsBuffer = buffer(PARAMS_BYTES, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const phasors = buffer(reference.phasors.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    device.queue.writeBuffer(phasors, 0, reference.phasors);
    const wanted = buffer(N * N * 16, GPUBufferUsage.STORAGE);
    const shown = buffer(N * N * 16, GPUBufferUsage.STORAGE);
    const phases = buffer(N * N * 16, GPUBufferUsage.STORAGE);
    const fields = buffer(LAYERS * N * N * 16, GPUBufferUsage.STORAGE);

    const waves = device.createTexture({
      size: [N, N, WAVE_LAYERS],
      format: "rgba16float",
      mipLevelCount: LEVELS,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    const level = (mip: number) => waves.createView({ dimension: "2d-array", baseMipLevel: mip, mipLevelCount: 1 });
    const variances = this.filterSlopes(reference);
    const windMap = buffer(6 * MAP * MAP * 16, GPUBufferUsage.STORAGE);

    const all = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE;
    this.layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: all, buffer: { type: "uniform" } },
        { binding: 1, visibility: all, texture: { viewDimension: "2d-array" } },
        { binding: 2, visibility: all, texture: { viewDimension: "3d" } },
        { binding: 3, visibility: all, sampler: {} },
        { binding: 4, visibility: all, sampler: {} },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 6, visibility: all, texture: {} },
        { binding: 7, visibility: all, buffer: { type: "uniform" } },
      ],
    });
    const fixed: GPUBindGroupEntry[] = [
      { binding: 0, resource: { buffer: this.paramsBuffer } },
      { binding: 1, resource: waves.createView({ dimension: "2d-array" }) },
      { binding: 2, resource: variances.createView() },
      {
        binding: 3,
        resource: device.createSampler({
          addressModeU: "repeat", addressModeV: "repeat",
          magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", maxAnisotropy: 16,
        }),
      },
      { binding: 4, resource: device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" }) },
      { binding: 5, resource: { buffer: windMap } },
    ];
    const bind = (): void => {
      this.bound = device.createBindGroup({
        layout: this.layout,
        entries: [...fixed, { binding: 6, resource: this.wake.view }, { binding: 7, resource: { buffer: this.wake.uniform } }],
      });
    };
    this.wake = new Wake(device, body, bind);
    bind();

    const compute = (label: string, code: string, resources: GPUBindingResource[]) => {
      const pipeline = device.createComputePipeline({ label, layout: "auto", compute: { module: device.createShaderModule({ label, code }) } });
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: resources.map((resource, binding) => ({ binding, resource })),
      });
      return { pipeline, group };
    };
    const foam = buffer(N * N * 4, GPUBufferUsage.STORAGE);
    const layers = (baseArrayLayer: number) =>
      waves.createView({ dimension: "2d-array", baseArrayLayer, arrayLayerCount: 2, baseMipLevel: 0, mipLevelCount: 1 });
    this.foam = compute("ocean foam", foamSource.replaceAll("${N}", `${N}`).replaceAll("${TRAINS}", `${TRAINS}`),
      [{ buffer: this.paramsBuffer }, layers(3), { buffer: foam }, layers(LAYERS)]);
    this.windMap = compute("ocean wind map", bodyWgsl(body) + wind.wgsl + windMapSource.replaceAll("${MAP}", `${MAP}`),
      [{ buffer: wind.buffer }, { buffer: windMap }]);

    const simulateModule = device.createShaderModule({
      code: bodyWgsl(body) + simulateSource.replaceAll("${N}", `${N}`).replaceAll("${N2}", `${2 * N}`)
        .replaceAll("${TRAINS}", `${TRAINS}`).replace("${K_MIN}", K_MIN.join(", ")).replace("${CHOP}", `${CHOP}`),
    });
    const pass = (entryPoint: string, bindings: [number, GPUBindingResource][]) => {
      const pipeline = device.createComputePipeline({
        layout: "auto",
        compute: { module: simulateModule, entryPoint },
      });
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: bindings.map(([binding, resource]) => ({ binding, resource })),
      });
      return { pipeline, group };
    };
    const data: [number, GPUBindingResource] = [3, { buffer: fields }];
    this.simulate = {
      shape: pass("shape", [[0, { buffer: this.paramsBuffer }], [5, { buffer: wanted }]]),
      ease: pass("ease", [[0, { buffer: this.paramsBuffer }], [5, { buffer: wanted }], [6, { buffer: shown }]]),
      spectrum: pass("spectrum", [
        [0, { buffer: this.paramsBuffer }], [1, { buffer: phasors }], [2, { buffer: phases }], data, [6, { buffer: shown }],
      ]),
      rows: pass("rows", [data]),
      columns: pass("columns", [data, [4, level(0)]]),
    };

    const mipPipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: mipsSource }) },
    });
    this.mips = {
      pipeline: mipPipeline,
      groups: Array.from({ length: LEVELS - 1 }, (_, mip) => device.createBindGroup({
        layout: mipPipeline.getBindGroupLayout(0),
        entries: [level(mip), level(mip + 1)].map((resource, binding) => ({ binding, resource })),
      })),
    };

    this.belowBuffer = buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    this.heightBuffer = buffer(4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    for (let i = 0; i < READBACKS; i++) this.free.push(buffer(4, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST));
    const probeLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      ],
    });
    const emptyLayout = device.createBindGroupLayout({ entries: [] });
    this.probe = {
      pipeline: device.createComputePipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [probeLayout, emptyLayout, emptyLayout, this.layout] }),
        compute: { module: device.createShaderModule({ code: bodyWgsl(body) + this.wgsl + heightSource }) },
      }),
      group: device.createBindGroup({
        layout: probeLayout,
        entries: [
          { binding: 0, resource: { buffer: this.belowBuffer } },
          { binding: 1, resource: { buffer: this.heightBuffer } },
        ],
      }),
      empty: device.createBindGroup({ layout: emptyLayout, entries: [] }),
    };

    const texels = (4 ** LEVELS - 1) / 3;
    this.ownBytes = phasors.size + wanted.size + shown.size + phases.size + fields.size + texels * WAVE_LAYERS * 8 + VARIANCES ** 3 * 8
      + foam.size + windMap.size + PARAMS_BYTES + 16 + 4 + READBACKS * 4;
  }

  /** The table of slope variances left once a pixel has filtered the waves, computed once. */
  private filterSlopes(reference: Reference): GPUTexture {
    const device = this.device;
    const amplitudes = device.createBuffer({ size: reference.amplitudes.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(amplitudes, 0, reference.amplitudes);
    const table = device.createTexture({
      size: [VARIANCES, VARIANCES, VARIANCES],
      dimension: "3d",
      format: "rgba16float",
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    const uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(uniform, 0, new Float32Array([...GRIDS, reference.slopeVarianceDelta, 0, 0, 0]));
    const pipeline = device.createComputePipeline({
      layout: "auto",
      compute: {
        module: device.createShaderModule({
          code: variancesSource.replace("${N}", `${N}`).replace("${SIZE}", `${VARIANCES}`),
        }),
      },
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ buffer: uniform }, { buffer: amplitudes }, table.createView()]
        .map((resource, binding) => ({ binding, resource })),
    }));
    pass.dispatchWorkgroups(VARIANCES, VARIANCES, VARIANCES);
    pass.end();
    device.queue.submit([encoder.finish()]);
    amplitudes.destroy();
    return table;
  }

  /**
   * Looks at the weather about once a second, a little each frame; after a jump
   * in place or time, all at once. Returns whether the sea jumps.
   */
  private look(up: Vec3, position: Vec3, dt: number): boolean {
    const time = this.weather.time;
    const jump = !this.sea
      || Math.abs(time - this.lastTime) > TIME_JUMP
      || Math.hypot(position[0] - this.lastPos[0], position[1] - this.lastPos[1], position[2] - this.lastPos[2]) > PLACE_JUMP;
    this.lastTime = time;
    this.lastPos[0] = position[0];
    this.lastPos[1] = position[1];
    this.lastPos[2] = position[2];
    this.lookedAt += dt;
    if (jump) this.pending = null;
    else if (!this.pending && this.lookedAt < LOOK) return false;
    this.pending ??= seaAt(this.body, up, this.wind, this.weather, this.field);
    const until = jump ? Infinity : performance.now() + BUDGET;
    let step = this.pending.next();
    while (!step.done && performance.now() < until) step = this.pending.next();
    if (step.done) {
      this.sea = step.value;
      this.pending = null;
      this.lookedAt = 0;
      this.fresh = true;
    }
    return jump;
  }

  /** Writes the wind sea and swell into the parameters, in the pattern's axes, and what they come to. */
  private want({ state, bands, gain, breaking }: Sea): void {
    const p = this.params;
    const inPattern = ({ direction }: WaveTrain) => {
      const x = direction[0] * p[0] + direction[1] * p[1] + direction[2] * p[2];
      const y = direction[0] * p[4] + direction[1] * p[5] + direction[2] * p[6];
      const l = Math.hypot(x, y) || 1;
      return [x / l, y / l];
    };
    p[26] = gain;
    p.set([state.windSpeed, state.waveAge, ...inPattern(state.windSea)], 32);
    const wanted = this.wanted;
    wanted.slopes = [...bands.slopes];
    wanted.longest = SHORTEST_PEAK;
    wanted.lift = bands.lift;
    wanted.speed = state.windSpeed;
    wanted.breaking = breaking;
    let variance = bands.height;
    const gravity = gravityOf(this.body);
    const length = (period: number) => (gravity * period * period) / (2 * Math.PI);
    if (state.windSea.height > 0.3) wanted.longest = Math.max(wanted.longest, length(state.windSea.period));
    p.fill(0, 36, 36 + 4 * TRAINS);
    state.swells.forEach((swell, i) => {
      const k = (2 * Math.PI) / length(swell.period);
      const share = (swell.height / 4) ** 2;
      p.set([k, share, ...inPattern(swell)], 36 + 4 * i);
      variance += share;
      wanted.lift += k * share;
      wanted.slopes[0] += k * k * share;
      if (swell.height > 0.3) wanted.longest = Math.max(wanted.longest, length(swell.period));
    });
    wanted.deviation = Math.sqrt(variance);
  }

  update(view: ViewState, dt: number, encoder: GPUCommandEncoder): void {
    const up = this.follow(view.surfacePos);
    this.washTime = (this.washTime + dt) % WASH_PERIOD;
    this.elapsed += dt;

    // No wave is resolved once a pixel spans half of the longest, taking a screen to be at most
    // 2000 pixels tall.
    const altitude = view.altitudeSea ?? Infinity;
    const active = (Math.min(altitude, this.lakeBelow) * view.fovY) / 2000 < this.eased.longest / 2;

    const p = this.params;
    // High up the sea is not looked at, and jumps to what it has become on the way down.
    let jump = false;
    if (active) jump = this.look(up, view.surfacePos, dt) || !this.filled;
    else {
      this.sea = null;
      this.pending = null;
    }
    const shape = active && this.fresh && this.sea !== null;
    if (shape) {
      this.want(this.sea!);
      this.fresh = false;
    }
    const run = active && (dt > 0 || !this.filled || jump);
    this.filled = active;

    const ease = jump ? 1 : 1 - Math.exp(-dt / EASE);
    const { eased, wanted } = this;
    eased.deviation += (wanted.deviation - eased.deviation) * ease;
    eased.longest += (wanted.longest - eased.longest) * ease;
    wanted.slopes.forEach((slope, g) => (eased.slopes[g] += (slope - eased.slopes[g]) * ease));
    eased.lift += (wanted.lift - eased.lift) * ease;
    eased.speed += (wanted.speed - eased.speed) * ease;
    eased.breaking += (wanted.breaking - eased.breaking) * ease;
    const slopes = eased.slopes.reduce((a, b) => a + b);
    eased.slopes.forEach((slope, g) => (p[11 + 4 * g] = slope / Math.max(slopes, 1e-9)));
    // A field this size holds crests of about five deviations.
    p[24] = 6 * Math.max(eased.deviation, wanted.deviation, 0.02);
    p.set([ease, 4 * eased.deviation, eased.longest, slopes / this.referenceSlopes], 28);
    p[3] = active ? 1 : 0;
    p[7] = this.washTime;
    this.anchors.forEach((anchor, g) => p.set(anchor, 8 + 4 * g));
    // Breaking where the second grid folds this many spreads or more: fitted by measurement so that
    // the foam covers what ocean_coverage in surface.wgsl says. Light wind breaks nothing.
    const threshold = eased.breaking > 4 ? 2.87 - 0.062 * Math.min(eased.breaking, 20) : 100;
    p.set([threshold, eased.breaking, CHOP * Math.sqrt(eased.slopes[1]), CHOP * Math.sqrt(eased.slopes[0])], 48);
    if (run) {
      p[25] = this.elapsed;
      const step = (DRIFT * eased.speed * this.elapsed) / GRIDS[0];
      this.drift[0] = (this.drift[0] + step * p[34] + 1) % 1;
      this.drift[1] = (this.drift[1] + step * p[35] + 1) % 1;
      const across = GRIDS[0] / GRIDS[1];
      p.set([(this.drift[0] * across) % 1, (this.drift[1] * across) % 1, jump ? 0 : Math.exp(-this.elapsed / FOAM_LIFE), CHOP * eased.lift], 52);
      this.elapsed = 0;
    }
    p.set(view.surfacePos.map((x) => x / this.body.radius), 56);
    this.device.queue.writeBuffer(this.paramsBuffer, 0, p);

    let depth = 0;
    if (active && altitude < RIDE_ALTITUDE) {
      // Without a height field, ground that stands clear of the sea is land and the rest is deep.
      if (this.field) depth = -this.field.heightAt(up);
      else if (altitude - (view.altitudeGround ?? altitude) < 0.5) depth = 1e4;
    }
    this.riding = depth > 0;
    if (!this.riding) this.heightAtCamera = 0;
    const readback = this.riding ? this.free.pop() : undefined;
    const bake = ++this.mapAge >= MAP_FRAMES;
    if (!run && !readback && !bake) return;

    const pass = encoder.beginComputePass();
    if (bake) {
      this.mapAge = 0;
      pass.setPipeline(this.windMap.pipeline);
      pass.setBindGroup(0, this.windMap.group);
      pass.dispatchWorkgroups(MAP / 8, MAP / 8, 6);
    }
    if (run) {
      const { spectrum, rows, columns } = this.simulate;
      const dispatch = (stage: typeof spectrum, x: number, y: number, z: number) => {
        pass.setPipeline(stage.pipeline);
        pass.setBindGroup(0, stage.group);
        pass.dispatchWorkgroups(x, y, z);
      };
      if (shape) dispatch(this.simulate.shape, N / 8, N / 8, 1);
      dispatch(this.simulate.ease, N / 8, N / 8, 1);
      dispatch(spectrum, N / 8, N / 8, 1);
      dispatch(rows, N, LAYERS, 1);
      dispatch(columns, N, LAYERS, 1);
      dispatch(this.foam, N / 8, N / 8, 1);
      pass.setPipeline(this.mips.pipeline);
      this.mips.groups.forEach((group, mip) => {
        const size = Math.ceil((N >> (mip + 1)) / 8);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(size, size, WAVE_LAYERS);
      });
    }
    if (readback) {
      this.below.set(up);
      this.below[3] = depth;
      this.device.queue.writeBuffer(this.belowBuffer, 0, this.below);
      pass.setPipeline(this.probe.pipeline);
      pass.setBindGroup(0, this.probe.group);
      pass.setBindGroup(1, this.probe.empty);
      pass.setBindGroup(2, this.probe.empty);
      pass.setBindGroup(3, this.bindGroup);
      pass.dispatchWorkgroups(1);
    }
    pass.end();
    if (readback) {
      encoder.copyBufferToBuffer(this.heightBuffer, 0, readback, 0, 4);
      this.copied = readback;
    }
  }

  /** Maps the last update's copy. Call once its encoder has been submitted. */
  collect(): void {
    const buffer = this.copied;
    if (!buffer) return;
    this.copied = null;
    buffer.mapAsync(GPUMapMode.READ).then(
      () => {
        const height = new Float32Array(buffer.getMappedRange())[0];
        // Navigation smooths the height, and would never recover from a NaN.
        if (this.riding && Number.isFinite(height)) this.heightAtCamera = height;
        buffer.unmap();
        this.free.push(buffer);
      },
      // Mapping fails only when the device is lost, which is reported elsewhere.
      () => {},
    );
  }

  /**
   * Parallel-transports the pattern axes to the camera's new vertical and advances the pattern
   * coordinate by the distance covered, so that waves stay where they are on the water.
   */
  private follow(position: Vec3): [number, number, number] {
    const radius = Math.hypot(...position);
    const up: [number, number, number] = [position[0] / radius, position[1] / radius, position[2] / radius];
    const old = this.up ?? up;
    const e = this.up ? this.axis : perpendicular(up);
    const sum = [old[0] + up[0], old[1] + up[1], old[2] + up[2]];
    const facing = 1 + old[0] * up[0] + old[1] * up[1] + old[2] * up[2];
    // Opposite verticals have no shortest path between them; any axis will do then.
    const carried = facing > 1e-6 ? e.map((x, i) => x - ((e[0] * up[0] + e[1] * up[1] + e[2] * up[2]) / facing) * sum[i]) : perpendicular(up);
    const along = carried[0] * up[0] + carried[1] * up[1] + carried[2] * up[2];
    const next = carried.map((x, i) => x - along * up[i]);
    const length = Math.hypot(...next);
    this.axis = [next[0] / length, next[1] / length, next[2] / length];
    this.up = up;

    const step = [up[0] - old[0], up[1] - old[1], up[2] - old[2]];
    const chord = Math.hypot(...step);
    if (chord > 0) {
      // Metres of arc per unit of chord.
      const arc = (this.body.radius * 2 * Math.asin(Math.min(1, chord / 2))) / chord;
      const x = [e[0] + this.axis[0], e[1] + this.axis[1], e[2] + this.axis[2]];
      const scale = arc / Math.hypot(...x);
      const middle = [sum[0] / 2, sum[1] / 2, sum[2] / 2];
      const z = [middle[1] * x[2] - middle[2] * x[1], middle[2] * x[0] - middle[0] * x[2], middle[0] * x[1] - middle[1] * x[0]];
      const dx = (step[0] * x[0] + step[1] * x[1] + step[2] * x[2]) * scale;
      const dz = (step[0] * z[0] + step[1] * z[1] + step[2] * z[2]) * scale;
      this.anchors.forEach((anchor, g) => {
        const x = anchor[0] + dx / GRIDS[g];
        const z = anchor[1] + dz / GRIDS[g];
        anchor[0] = x - Math.floor(x);
        anchor[1] = z - Math.floor(z);
      });
    }

    const a = this.axis;
    this.params.set(a, 0);
    this.params.set([up[1] * a[2] - up[2] * a[1], up[2] * a[0] - up[0] * a[2], up[0] * a[1] - up[1] * a[0]], 4);
    return up;
  }
}

/** Any unit vector at right angles to the unit vector `v`. */
function perpendicular(v: Vec3): [number, number, number] {
  const [x, y, z] = v;
  const p: [number, number, number] = Math.abs(x) < 0.6 ? [0, z, -y] : [-z, 0, x];
  const length = Math.hypot(...p);
  return [p[0] / length, p[1] / length, p[2] / length];
}
