/**
 * Moves the clouds' noise with the local wind. Wind coordinates turn as one
 * piece; each cloud lookup is also shifted by what the wind differs from that,
 * times the drift seconds since the middle of a cycle. A cycle keeps the wind
 * of its middle, so its motion is steady, and has its own place in the noise.
 * Next to its ends it cross-fades into its neighbour.
 */
import { bodyWgsl, type Body } from "../../bodies/body.ts";
import type { Vec3 } from "../../contracts.ts";
import type { Air } from "../../sky/air.ts";
import { EQUINOX, seasonJumped, type Season } from "../../weather/heat.ts";
import noiseSource from "../../weather/noise.wgsl" with { type: "text" };
import type { Weather, WeatherSettings } from "../../weather/index.ts";
import { Wind } from "../../wind/index.ts";
import driftSource from "./drift.wgsl" with { type: "text" };

/** Texels across a face of the baked wind, about 78 km each. */
const GRID = 128;
/**
 * The near clouds and those seen from orbit: drift seconds from one cycle to the
 * next, the share of that spent cross-fading, how far apart in the noise the
 * cycles lie, and the heights whose wind is baked (cumulus, then cirrus).
 */
const KINDS = [
  { period: 36 * 60, fade: 0.2, jump: 1e5, heights: [2_000, 8_000] },
  { period: 6 * 3600, fade: 0.3, jump: 4e6, heights: [2_000] },
] as const;
/** Words of one cloud_Phase in density.wgsl; two for each kind. */
const PHASE = 8;
/** Parts of `jump` by which each cycle's place moves on from the last. */
const STEPS = [0.618034, 0.754878, 0.56984] as const;
/** Air thick and deep enough that it does not thin the wind at cloud height. */
const AIR = { settings: { density: 1, height: 100 } } as unknown as Air;
const SMOOTH = { gusts: false, terrain: false } as const;

/** What one cube pair or cube of the texture holds: the wind of one cycle. */
interface Slot {
  /** The wind at a setting of 1, at the drift `centre`. */
  readonly wind: Wind;
  centre: number;
  /** The seed and temperature it was baked for. */
  world: string;
  /** The season it was baked for, which it keeps while the year runs on, so that its motion is steady. */
  season: Season;
  readonly jobs: readonly { readonly buffer: GPUBuffer; readonly group: GPUBindGroup }[];
}

export class CloudDrift {
  /** A cube array: near slot s holds layers 2s (2 km) and 2s + 1 (8 km), orbit slot s layer 4 + s. */
  readonly view: GPUTextureView;
  /** The cycles under way, as cloud_Params.phases. */
  readonly phases = new Float32Array(2 * KINDS.length * PHASE);
  /** Metres per drift second of the clouds at 2 km over the camera, surface axes. */
  readonly velocity: [number, number, number] = [0, 0, 0];
  readonly gpuBytes: number;

  private readonly pipeline: GPUComputePipeline;
  private readonly slots: readonly (readonly Slot[])[];
  private readonly job = new Float32Array(2);
  private readonly sample: [number, number, number] = [0, 0, 0];

  /** `frame` is the speed in m/s at the equator at which wind coordinates turn. */
  constructor(private readonly device: GPUDevice, private readonly body: Body, private readonly weather: Weather, private readonly frame: number) {
    const cubes = KINDS.reduce((sum, kind) => sum + 2 * kind.heights.length, 0);
    const texture = device.createTexture({
      size: [GRID, GRID, 6 * cubes],
      format: "rgba16float",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    this.view = texture.createView({ dimension: "cube-array" });
    const out = texture.createView({ dimension: "2d-array" });

    let source: WeatherSettings | null = null;
    let unit: WeatherSettings;
    const unitSettings = (): WeatherSettings => {
      if (source !== weather.settings) unit = { ...(source = weather.settings), wind: 1 };
      return unit;
    };

    let pipeline: GPUComputePipeline | null = null;
    let layer = 0;
    this.slots = KINDS.map((kind) => [0, 1].map(() => {
      const slot: Pick<Slot, "centre" | "world" | "season"> = { centre: 0, world: "", season: EQUINOX };
      const wind = new Wind(device, body, {
        get settings() {
          return unitSettings();
        },
        get time() {
          return slot.centre;
        },
        get season() {
          return slot.season;
        },
        driftAt: (time) => time,
        fairAt: (drift) => weather.fairAt(drift),
        systems: weather.systems,
      }, AIR, () => 0);
      pipeline ??= device.createComputePipeline({
        label: "cloud drift",
        layout: "auto",
        compute: { module: device.createShaderModule({ label: "cloud drift", code: bodyWgsl(body) + wind.wgsl + noiseSource + driftSource }), entryPoint: "drift" },
      });
      const jobs = kind.heights.map((height) => {
        const buffer = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(buffer, 8, new Float32Array([height]));
        device.queue.writeBuffer(buffer, 12, new Uint32Array([layer]));
        device.queue.writeBuffer(buffer, 16, new Float32Array([frame]));
        layer += 6;
        const group = device.createBindGroup({
          layout: pipeline!.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: wind.buffer } },
            { binding: 1, resource: { buffer } },
            { binding: 2, resource: out },
          ],
        });
        return { buffer, group };
      });
      return Object.assign(slot, { wind, jobs });
    }));
    this.pipeline = pipeline!;
    this.gpuBytes = 8 * GRID * GRID * 6 * cubes + this.slots.flat().reduce((sum, s) => sum + s.wind.buffer.size + 32 * s.jobs.length, 0);
  }

  /** Sets `phases` and `velocity` for the weather's drift, baking what they newly need. */
  update(camera: Vec3, encoder: GPUCommandEncoder): void {
    const drift = this.weather.drift;
    const { settings: { seed, temperature }, season } = this.weather;
    const world = `${seed} ${temperature}`;
    const length = Math.hypot(...camera);
    const up: Vec3 = [camera[0] / length, camera[1] / length, camera[2] / length];
    this.velocity.fill(0);
    KINDS.forEach(({ period, fade, jump }, k) => {
      const turns = drift / period;
      const cycle = Math.round(turns);
      const part = turns - cycle;
      const t = Math.min(1, Math.max(0, (Math.abs(part) - 0.5 + fade / 2) / fade));
      const other = t * t * (3 - 2 * t);
      for (const [n, weight] of [[cycle, 1 - other], [cycle + (part < 0 ? -1 : 1), other]]) {
        const index = Math.abs(n % 2);
        const at = PHASE * (2 * k + index);
        const p = this.phases;
        // Cycle 0 lies where the noise was chosen to start the player in sunlight.
        for (let i = 0; i < 3; i++) p[at + i] = (n * STEPS[i] - Math.floor(n * STEPS[i])) * jump;
        p[at + 3] = drift - n * period;
        p[at + 4] = weight;
        if (weight <= 0) continue;
        const slot = this.slots[k][index];
        if (slot.world !== world || slot.centre !== n * period || seasonJumped(slot.season, season)) {
          slot.world = world;
          slot.season = season;
          slot.centre = n * period;
          this.bake(slot, encoder);
        }
        if (k > 0) continue;
        const v = slot.wind.at(up, KINDS[0].heights[0], SMOOTH, this.sample);
        for (let i = 0; i < 3; i++) this.velocity[i] += weight * v[i];
      }
    });
  }

  private bake(slot: Slot, encoder: GPUCommandEncoder): void {
    slot.wind.update([0, 0, 0]);
    const angle = ((this.frame * slot.centre) / this.body.radius) % (2 * Math.PI);
    this.job[0] = Math.cos(angle);
    this.job[1] = Math.sin(angle);
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipeline);
    for (const { buffer, group } of slot.jobs) {
      this.device.queue.writeBuffer(buffer, 0, this.job);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(GRID / 8, GRID / 8, 6);
    }
    pass.end();
  }
}
