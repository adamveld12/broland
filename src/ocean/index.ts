import { PLANET, type HeightField, type OceanSurface, type Vec3, type ViewState } from "../contracts.ts";
import heightSource from "./height.wgsl" with { type: "text" };
import mipsSource from "./mips.wgsl" with { type: "text" };
import simulateSource from "./simulate.wgsl" with { type: "text" };
import { buildSpectrum, N, PATCHES } from "./spectrum.ts";
import surfaceSource from "./surface.wgsl" with { type: "text" };

const CASCADES = PATCHES.length;
const LEVELS = Math.log2(N) + 1;
/** Seconds after which the motion repeats. */
const PERIOD = 1000;
const FOAM_SECONDS = 1.2;
const MAX_HEIGHT = 3;
const PARAMS_BYTES = 112;
const READBACKS = 3;
/** Above this the camera cannot be riding the waves. */
const RIDE_ALTITUDE = 100;

export class Ocean implements OceanSurface {
  readonly wgsl = `const ocean_N = ${N};\n${surfaceSource}`;
  readonly layout: GPUBindGroupLayout;
  readonly bindGroup: GPUBindGroup;
  readonly maxHeight = MAX_HEIGHT;
  readonly gpuBytes: number;
  heightAtCamera = 0;
  /** Significant wave height of the sea state, metres. */
  readonly significantHeight: number;
  /** Mean square slope of the whole spectrum in deep water. */
  readonly slopeVariance: number;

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
  // and the pattern coordinate under the camera in patches, per cascade.
  private up: [number, number, number] | null = null;
  private axis: [number, number, number] = [0, 0, 0];
  private readonly anchors = PATCHES.map(() => [0, 0]);
  private time = 0;
  private filled = false;

  /** With `field`, the height at the camera shrinks in shallow water as the drawn waves do. */
  constructor(private readonly device: GPUDevice, private readonly field?: HeightField) {
    const spectrum = buildSpectrum();
    this.significantHeight = 4 * Math.sqrt(spectrum.heightVariance);
    this.slopeVariance = spectrum.slopeVariance.reduce((a, b) => a + b, spectrum.tail);
    PATCHES.forEach((patch, c) => this.params.set([0, 0, patch, spectrum.slopeVariance[c]], 8 + 4 * c));
    this.params.set([spectrum.tail, MAX_HEIGHT, 1, 0], 24);

    const buffer = (size: number, usage: number) => device.createBuffer({ size, usage });
    this.paramsBuffer = buffer(PARAMS_BYTES, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const amplitudes = buffer(spectrum.amplitudes.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    device.queue.writeBuffer(amplitudes, 0, spectrum.amplitudes);
    const fields = buffer(CASCADES * N * N * 32, GPUBufferUsage.STORAGE);
    const foam = buffer(N * N * 4, GPUBufferUsage.STORAGE);

    const textures = [0, 1].map(() => device.createTexture({
      size: [N, N, CASCADES],
      format: "rgba16float",
      mipLevelCount: LEVELS,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    }));
    const level = (texture: GPUTexture, mip: number) =>
      texture.createView({ dimension: "2d-array", baseMipLevel: mip, mipLevelCount: 1 });

    const all = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE;
    this.layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: all, buffer: { type: "uniform" } },
        { binding: 1, visibility: all, texture: { viewDimension: "2d-array" } },
        { binding: 2, visibility: all, texture: { viewDimension: "2d-array" } },
        { binding: 3, visibility: all, sampler: {} },
      ],
    });
    this.bindGroup = device.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer: this.paramsBuffer } },
        { binding: 1, resource: textures[0].createView({ dimension: "2d-array" }) },
        { binding: 2, resource: textures[1].createView({ dimension: "2d-array" }) },
        {
          binding: 3,
          resource: device.createSampler({
            addressModeU: "repeat", addressModeV: "repeat",
            magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", maxAnisotropy: 4,
          }),
        },
      ],
    });

    const simulateModule = device.createShaderModule({
      code: simulateSource
        .replaceAll("${N}", `${N}`)
        .replaceAll("${N2}", `${2 * N}`)
        .replaceAll("${PERIOD}", `${PERIOD}`),
    });
    const pass = (entryPoint: string, bindings: [number, GPUBindingResource][], constants?: Record<string, number>) => {
      const pipeline = device.createComputePipeline({
        layout: "auto",
        compute: { module: simulateModule, entryPoint, constants },
      });
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: bindings.map(([binding, resource]) => ({ binding, resource })),
      });
      return { pipeline, group };
    };
    const uniform: [number, GPUBindingResource] = [0, { buffer: this.paramsBuffer }];
    const data: [number, GPUBindingResource] = [2, { buffer: fields }];
    this.simulate = {
      spectrum: pass("spectrum", [uniform, [1, { buffer: amplitudes }], data]),
      rows: pass("fft", [data], { columns: 0 }),
      columns: pass("fft", [data], { columns: 1 }),
      assemble: pass("assemble", [
        uniform, data, [3, { buffer: foam }],
        [4, level(textures[0], 0)], [5, level(textures[1], 0)],
      ]),
    };

    const mipPipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: mipsSource }) },
    });
    this.mips = {
      pipeline: mipPipeline,
      groups: Array.from({ length: LEVELS - 1 }, (_, mip) => device.createBindGroup({
        layout: mipPipeline.getBindGroupLayout(0),
        entries: [
          level(textures[0], mip), level(textures[1], mip),
          level(textures[0], mip + 1), level(textures[1], mip + 1),
        ].map((resource, binding) => ({ binding, resource })),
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
        compute: { module: device.createShaderModule({ code: this.wgsl + heightSource }) },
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
    this.gpuBytes = spectrum.amplitudes.byteLength + fields.size + foam.size + 2 * texels * CASCADES * 8
      + PARAMS_BYTES + 16 + 4 + READBACKS * 4;
  }

  update(view: ViewState, dt: number, encoder: GPUCommandEncoder): void {
    this.collect();
    const up = this.follow(view.surfacePos);
    this.time = (this.time + dt) % PERIOD;

    // The longest waves disappear once a pixel is a twelfth of the largest patch, taking a screen
    // to be at most 2000 pixels tall.
    const altitude = view.altitudeSea ?? Infinity;
    const active = (altitude * view.fovY) / 2000 < PATCHES[0] / 12;
    const p = this.params;
    p[3] = active ? 1 : 0;
    p[7] = this.time;
    this.anchors.forEach((anchor, c) => p.set(anchor, 8 + 4 * c));
    p[26] = Math.exp(-dt / FOAM_SECONDS);
    this.device.queue.writeBuffer(this.paramsBuffer, 0, p);

    const run = active && (dt > 0 || !this.filled);
    this.filled = active;

    let depth = 0;
    if (active && altitude < RIDE_ALTITUDE) {
      // Without a height field, ground that stands clear of the sea is land and the rest is deep.
      if (this.field) depth = -this.field.heightAt(up);
      else if (altitude - (view.altitudeGround ?? altitude) < 0.5) depth = 1e4;
    }
    this.riding = depth > 0;
    if (!this.riding) this.heightAtCamera = 0;
    const readback = this.riding ? this.free.pop() : undefined;
    if (!run && !readback) return;

    const pass = encoder.beginComputePass();
    if (run) {
      const { spectrum, rows, columns, assemble } = this.simulate;
      const dispatch = (stage: typeof spectrum, x: number, y: number, z: number) => {
        pass.setPipeline(stage.pipeline);
        pass.setBindGroup(0, stage.group);
        pass.dispatchWorkgroups(x, y, z);
      };
      dispatch(spectrum, N / 8, N / 8, CASCADES);
      dispatch(rows, N, CASCADES, 1);
      dispatch(columns, N, CASCADES, 1);
      dispatch(assemble, N / 8, N / 8, CASCADES);
      pass.setPipeline(this.mips.pipeline);
      this.mips.groups.forEach((group, mip) => {
        const size = Math.ceil((N >> (mip + 1)) / 8);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(size, size, CASCADES);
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

  /** Maps the last frame's copy, which has been submitted by now. */
  private collect(): void {
    const buffer = this.copied;
    if (!buffer) return;
    this.copied = null;
    buffer.mapAsync(GPUMapMode.READ).then(
      () => {
        if (this.riding) this.heightAtCamera = new Float32Array(buffer.getMappedRange())[0];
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
      const arc = (PLANET.radius * 2 * Math.asin(Math.min(1, chord / 2))) / chord;
      const x = [e[0] + this.axis[0], e[1] + this.axis[1], e[2] + this.axis[2]];
      const scale = arc / Math.hypot(...x);
      const middle = [sum[0] / 2, sum[1] / 2, sum[2] / 2];
      const z = [middle[1] * x[2] - middle[2] * x[1], middle[2] * x[0] - middle[0] * x[2], middle[0] * x[1] - middle[1] * x[0]];
      const dx = (step[0] * x[0] + step[1] * x[1] + step[2] * x[2]) * scale;
      const dz = (step[0] * z[0] + step[1] * z[1] + step[2] * z[2]) * scale;
      this.anchors.forEach((anchor, c) => {
        const x = anchor[0] + dx / PATCHES[c];
        const z = anchor[1] + dz / PATCHES[c];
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
