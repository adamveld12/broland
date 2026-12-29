import { gravityOf, type Body } from "../bodies/body.ts";
import source from "./waves.wgsl" with { type: "text" };

const SIZE = 128;
const LEVELS = 6;
const WAVES = 32;
/** Matches waves.wgsl's Wave. */
const STRIDE = 8;
/** Every frequency is a multiple of 2 pi over this, so time can wrap. */
const PERIOD = 64;

/**
 * Of flowing water. Layer 0: flow ripples, carried along. Layer 1: wind waves, which also travel.
 * Together about half the slope variance of the open sea: inland water is sheltered.
 */
export const WAVE_LAYERS = [
  /** Tile side in metres and mean square slope. */
  { tile: 5, variance: 0.007 },
  { tile: 11, variance: 0.008 },
] as const;

export class WaveTextures {
  readonly view: GPUTextureView;
  private readonly pipelines: GPUComputePipeline[];
  private readonly groups: GPUBindGroup[];
  private readonly targets: GPUBindGroup[] = [];
  private readonly time: GPUBuffer;
  private readonly data = new Float32Array(4);
  private first = true;

  constructor(private readonly device: GPUDevice, body: Body) {
    const texture = device.createTexture({
      label: "river waves",
      size: [SIZE, SIZE, WAVE_LAYERS.length],
      mipLevelCount: LEVELS,
      format: "rgba16float",
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.view = texture.createView({ dimension: "2d-array" });

    const waves = device.createBuffer({ size: WAVE_LAYERS.length * WAVES * STRIDE * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(waves, 0, makeWaves(gravityOf(body)));
    this.time = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

    const stage = GPUShaderStage.COMPUTE;
    const inputs = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: stage, buffer: { type: "read-only-storage" } },
        { binding: 1, visibility: stage, buffer: {} },
      ],
    });
    const outputs = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: stage, storageTexture: { format: "rgba16float", viewDimension: "2d-array" } }],
    });
    const module = device.createShaderModule({ label: "river waves", code: source });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [inputs, outputs] });
    this.pipelines = WAVE_LAYERS.map((_, LAYER) =>
      device.createComputePipeline({ layout, compute: { module, entryPoint: "main", constants: { LAYER } } }));
    this.groups = [device.createBindGroup({
      layout: inputs,
      entries: [{ binding: 0, resource: { buffer: waves } }, { binding: 1, resource: { buffer: this.time } }],
    })];
    for (let level = 0; level < LEVELS; level++) {
      this.targets.push(device.createBindGroup({
        layout: outputs,
        entries: [{ binding: 0, resource: texture.createView({ dimension: "2d-array", baseMipLevel: level, mipLevelCount: 1 }) }],
      }));
    }
  }

  /** Writes the travelling layer for `seconds`, and the other once. */
  update(encoder: GPUCommandEncoder, seconds: number): void {
    this.data[0] = seconds % PERIOD;
    this.device.queue.writeBuffer(this.time, 0, this.data);
    const pass = encoder.beginComputePass();
    pass.setBindGroup(0, this.groups[0]);
    for (let layer = this.first ? 0 : 1; layer < WAVE_LAYERS.length; layer++) {
      pass.setPipeline(this.pipelines[layer]);
      for (let level = 0; level < LEVELS; level++) {
        pass.setBindGroup(1, this.targets[level]);
        const groups = Math.ceil((SIZE >> level) / 8);
        pass.dispatchWorkgroups(groups, groups);
      }
    }
    pass.end();
    this.first = false;
  }
}

/** Wave numbers from 2 to 32 cycles per tile with equal slope variance per octave. */
function makeWaves(gravity: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(WAVE_LAYERS.length * WAVES * STRIDE);
  let seed = 7;
  const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
  WAVE_LAYERS.forEach(({ tile, variance }, layer) => {
    const wind = layer === 1;
    const list: number[][] = [];
    let total = 0;
    for (let i = 0; i < WAVES; i++) {
      const n = 2 ** (1 + (4 * (i + random())) / WAVES);
      // Wind waves spread about the wind, which is +x.
      const angle = wind ? (random() + random() + random() - 1.5) * 1.3 : random() * 2 * Math.PI;
      let x = Math.round(n * Math.cos(angle));
      const y = Math.round(n * Math.sin(angle));
      if (x === 0 && y === 0) x = 2;
      const weight = 0.5 + random();
      total += (weight * weight) / 2;
      const omega = wind ? Math.sqrt((gravity * 2 * Math.PI * Math.hypot(x, y)) / tile) : 0;
      list.push([x, y, weight, random(), Math.round((omega * PERIOD) / (2 * Math.PI)) * ((2 * Math.PI) / PERIOD)]);
    }
    const scale = Math.sqrt(variance / total);
    list.forEach(([x, y, weight, phase, omega], i) => out.set([x, y, weight * scale, phase, omega], (layer * WAVES + i) * STRIDE));
  });
  return out;
}
