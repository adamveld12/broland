/**
 * The weather: its controls, its clock, and the cube map of cloud cover, type and
 * cirrus that shows it. The painted patterns are baked once; the map is repainted
 * from them a band per frame, moved by the winds and the cloud systems, over the
 * ground's moisture and mean height. Weather
 * time is a function of the simulated time, so the clock, the seed and the
 * controls are all there is to save.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { dot } from "../nav/math.ts";
import type { VectorRegion } from "../vector/types.ts";
import noiseSource from "./noise.wgsl" with { type: "text" };
import type { Json, Section } from "../studio/types.ts";
import { EQUINOX, seasonJumped, type Season } from "./heat.ts";
import { warmest } from "./local.ts";
import localSource from "./local.wgsl" with { type: "text" };
import mapSource from "./map.wgsl" with { type: "text" };
import patternSource from "./pattern.wgsl" with { type: "text" };
import { SYSTEM_WORDS, SYSTEMS, Systems, withBelts, type Climate } from "./systems.ts";

export interface WeatherSettings {
  readonly seed: number;
  /** -1 very dry, 0 normal, 1 very humid. */
  readonly humidity: number;
  /** Degrees above normal. */
  readonly temperature: number;
  /** -1 unstable, 1 stable. */
  readonly stability: number;
  /** Factor on the winds. */
  readonly wind: number;
  /** Factor on simulated time. */
  readonly speed: number;
  readonly paused: boolean;
}

const DEFAULTS: WeatherSettings = { seed: 0, humidity: 0, temperature: 0, stability: 0, wind: 1, speed: 1, paused: false };

export const WEATHER = 512;
export const WEATHER_LEVELS = 8;
const FIELDS = 256;
/** Texels of one face of the ground's moisture. */
const MOIST = 64;
/** Texels of one face of the ground's mean height, about 80 km each. */
const GROUND = 128;
/** Metres from the lowest to the highest cloud base, as density.wgsl's cloud_base reads them. */
const BASE_SPAN = 4800;
/** Milliseconds of a frame spent reading the ground's height, so that no frame hitches. */
const GROUND_MS = 6;
/** Settings of which a change needs no repaint: they only set how the clock runs on. */
const CLOCK: readonly (keyof WeatherSettings)[] = ["speed", "paused"];
/** The most bands painted in a frame of passing time, which bounds the GPU's share. */
const MOST_BANDS = 3;
const BAND = 128;
const BANDS_PER_FACE = WEATHER / BAND;
const BANDS = 6 * BANDS_PER_FACE;
/** Seconds of wind after which the map is worth repainting: it covers a tenth of a texel. */
const STALE = 100;
/** A jump of the winds' clock past this is painted in one go. */
const JUMP = 6 * 3600;
/** Days a background pattern lives before the next has replaced it. */
const CYCLE_DAYS = 4;
const GOLDEN_ANGLE = 2.39996;
/** The player's start, 34.87 S 166.02 W, where the systems are held off for the first day. */
export const START: Vec3 = [-0.79614, -0.19813, -0.57172];
/** Takes off the cover the moving systems add, so that the average stays the painted map's. */
const BIAS = 0.008;
/** How far the sun turns, radians, before the cloud's base is painted anew: a quarter of an hour. */
const SUN_STEP = 0.065;
const SWEEP_FLOATS = 20;

export class Weather {
  readonly section: Section;
  readonly gpuBytes: number;
  private settingsNow = DEFAULTS;
  /** Weather time is `offset + rate * simulated time`. */
  private offset = 0;
  /** The winds have carried the small clouds as far as `windShift + wind * time` seconds of normal wind. */
  private windShift = 0;
  private simulated = 0;
  private painted = NaN;
  private last = 0;
  /** Sweeps still to make after a change; the first ones only go half way, so nothing jumps. */
  private queued = 0;
  private next = 0;
  private sweeping = false;
  /** The sweep under way follows a change of controls or climate. */
  private renewing = false;
  private share = 1;
  private changed: () => void = () => {};

  /** The moving lows and clusters, as of `drift`. */
  readonly systems: Systems;
  /** Counts readings of the climate, for those who keep something made from it. */
  climateVersion = 0;
  private seasonNow = EQUINOX;
  /** The season when last painted. */
  private seasonPainted = EQUINOX;
  private readonly moisture = new Uint8Array(6 * MOIST * MOIST);
  private readonly ground = new Uint8Array(6 * GROUND * GROUND);
  /** Where the ground's height is still to be read, at first everywhere, and the next texel to look at. */
  private stale: VectorRegion[];
  private texel = 0;
  private readonly sweep = new Float32Array(SWEEP_FLOATS);
  /** Where it was warmest when last painted; and whether this painting is for a change in that. */
  private warm: readonly [number, number] = [0, 0];
  private hurried = false;
  private readonly systemData = new Uint32Array(SYSTEMS * SYSTEM_WORDS);
  private readonly sweepBuffer: GPUBuffer;
  private readonly systemBuffer: GPUBuffer;
  private readonly moistureMap: GPUTexture;
  readonly groundMap: GPUTexture;
  private readonly scratch: GPUTexture;
  private readonly paint: GPUComputePipeline;
  private readonly reduce: GPUComputePipeline;
  private readonly painting: GPUBindGroup[];
  private readonly reducing: GPUBindGroup[][];
  private readonly dynamic = [0];

  constructor(
    private readonly device: GPUDevice,
    private readonly body: Body,
    private readonly climateAt: Climate,
    private readonly heightAt: (dir: Vec3) => number,
    readonly map: GPUTexture,
  ) {
    this.stale = [{ centre: [1, 0, 0], radius: Math.PI * body.radius }];
    this.systems = new Systems(body);
    const buffer = (size: number, usage: number) => device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    this.sweepBuffer = buffer(SWEEP_FLOATS * 4, GPUBufferUsage.UNIFORM);
    this.systemBuffer = buffer(this.systemData.byteLength, GPUBufferUsage.UNIFORM);
    this.moistureMap = device.createTexture({
      size: [MOIST, MOIST, 6],
      format: "r8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.groundMap = device.createTexture({
      size: [GROUND, GROUND, 6],
      format: "r8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    const bands = buffer(BANDS * 256, GPUBufferUsage.UNIFORM);
    for (let band = 0; band < BANDS; band++) {
      device.queue.writeBuffer(bands, band * 256, new Uint32Array([(band % BANDS_PER_FACE) * BAND, Math.floor(band / BANDS_PER_FACE)]));
    }
    this.scratch = device.createTexture({
      size: [WEATHER, BAND],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });

    const patterns = this.bake();
    const code = noiseSource + patternSource + localSource + withBelts(mapSource)
      .replaceAll("${SYSTEMS}", String(SYSTEMS))
      .replace("${BIAS}", BIAS.toFixed(3))
      .replace("${START}", START.join(", "))
      .replace("${HALF}", `${WEATHER / 2}u`);
    const module = device.createShaderModule({ label: "weather map", code });
    const visibility = GPUShaderStage.COMPUTE;
    const uniform = (binding: number, hasDynamicOffset = false): GPUBindGroupLayoutEntry => ({ binding, visibility, buffer: { hasDynamicOffset } });
    const cube = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility, texture: { viewDimension: "cube" } });
    const layout = device.createBindGroupLayout({
      entries: [
        uniform(1),
        uniform(2, true),
        cube(3),
        uniform(4),
        cube(5),
        cube(6),
        { binding: 7, visibility, sampler: {} },
        { binding: 8, visibility, texture: {} },
        { binding: 9, visibility, storageTexture: { format: "rgba8unorm", viewDimension: "2d-array" } },
        cube(11),
      ],
    });
    this.paint = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      compute: { module, entryPoint: "paint" },
    });
    this.reduce = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "weather_mip" } });
    const face = (layer: number, level: number) => map.createView({
      dimension: "2d-array", baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: level, mipLevelCount: 1,
    });
    const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    const resources = (entries: readonly GPUBindingResource[], from: number) =>
      entries.map((resource, i) => ({ binding: from + i, resource }));
    const shared = resources([
      { buffer: this.sweepBuffer },
      { buffer: bands, size: 8 },
      this.moistureMap.createView({ dimension: "cube" }),
      { buffer: this.systemBuffer },
      patterns[0].createView({ dimension: "cube" }),
      patterns[1].createView({ dimension: "cube" }),
      sampler,
      this.scratch.createView(),
    ], 1);
    const high = { binding: 11, resource: this.groundMap.createView({ dimension: "cube" }) };
    this.painting = Array.from({ length: 6 }, (_, i) => device.createBindGroup({ layout, entries: [...shared, high, { binding: 9, resource: face(i, 0) }] }));
    this.reducing = Array.from({ length: 6 }, (_, i) =>
      Array.from({ length: WEATHER_LEVELS - 1 }, (_, level) => device.createBindGroup({
        layout: this.reduce.getBindGroupLayout(0),
        entries: resources([face(i, level + 1), face(i, level)], 9),
      })),
    );
    this.sampleClimate();

    this.gpuBytes = 24 * (WEATHER ** 2 + FIELDS ** 2) + 4 * WEATHER * BAND
      + SWEEP_FLOATS * 4 + this.systemData.byteLength + this.moisture.byteLength + this.ground.byteLength + BANDS * 256;

    this.section = {
      key: "weather",
      save: () => ({ json: { ...this.settingsNow, offset: this.offset, windShift: this.windShift } as Json }),
      load: (data) => this.load(data?.json ?? null),
      onChange: (listener) => (this.changed = listener),
    };
  }

  get settings(): WeatherSettings {
    return this.settingsNow;
  }

  /** How far the year is. A look into the past takes it as it is now. */
  get season(): Season {
    return this.seasonNow;
  }
  set season(season: Season) {
    if (season.land === this.seasonNow.land && season.sea === this.seasonNow.sea) return;
    this.seasonNow = season;
    if (seasonJumped(this.seasonPainted, season)) this.queued = 3;
  }

  /** Seconds of weather so far. */
  get time(): number {
    return this.offset + this.rate * this.simulated;
  }

  /** Seconds of normal wind that have carried the small clouds. */
  get drift(): number {
    return this.driftAt(this.time);
  }

  /** `drift` as it was, or will be, at a weather time under the present controls. */
  driftAt(time: number): number {
    return this.windShift + this.settingsNow.wind * time;
  }

  /** How much the player's start is still given fair weather at a drift, 0 to 1. */
  fairAt(drift: number): number {
    return this.settingsNow.seed === 0 ? Math.max(0, 1 - Math.abs(drift) / this.body.day) : 0;
  }

  /** The map is being renewed for a change, so what was on screen is out of date. */
  get repainting(): boolean {
    return this.queued > 0 || (this.sweeping && this.renewing);
  }

  /** Some of the ground's height is still to be read. */
  get regrounding(): boolean {
    return this.stale.length > 0;
  }

  private get rate(): number {
    return this.settingsNow.paused ? 0 : this.settingsNow.speed;
  }

  /** Changes controls; the weather's clock and the winds' reach carry on from where they are. */
  set(change: Partial<WeatherSettings>): void {
    const time = this.time;
    const drift = this.drift;
    const before = this.settingsNow;
    this.apply({ ...before, ...change });
    this.offset = time - this.rate * this.simulated;
    this.windShift = drift - this.settingsNow.wind * time;
    const keys = Object.keys(DEFAULTS) as (keyof WeatherSettings)[];
    if (keys.some((key) => !CLOCK.includes(key) && this.settingsNow[key] !== before[key])) this.queued = 3;
    this.changed();
  }

  /**
   * Shows the weather at a time that a game keeps, `simulated` being the clock
   * it runs by. The winds have carried it as far as if it had always been so,
   * so that all who are told the same see the same. Not a change to the world's.
   */
  drive(change: Partial<WeatherSettings>, time: number, simulated: number): void {
    const before = this.settingsNow;
    let key: keyof WeatherSettings;
    for (key in change) {
      if (change[key] === before[key]) continue;
      this.apply({ ...before, ...change });
      if (Object.keys(change).some((k) => !CLOCK.includes(k as keyof WeatherSettings) && this.settingsNow[k as keyof WeatherSettings] !== before[k as keyof WeatherSettings])) this.queued = 3;
      break;
    }
    this.simulated = simulated;
    this.offset = time - this.rate * simulated;
    this.windShift = 0;
  }

  /** Reads the ground's moisture again; the map follows. */
  sampleClimate(): void {
    let at = 0;
    for (let face = 0; face < 6; face++) {
      for (let y = 0; y < MOIST; y++) {
        for (let x = 0; x < MOIST; x++) {
          const dir = cubeDirection(face, ((x + 0.5) / MOIST) * 2 - 1, ((y + 0.5) / MOIST) * 2 - 1);
          this.moisture[at++] = Math.round(this.climateAt(dir, 0).moisture * 255);
        }
      }
    }
    this.device.queue.writeTexture({ texture: this.moistureMap }, this.moisture, { bytesPerRow: MOIST, rowsPerImage: MOIST }, [MOIST, MOIST, 6]);
    this.climateVersion++;
    this.queued = 3;
  }

  /** The ground has changed there, so its height is to be read again. */
  reground(regions: readonly VectorRegion[]): void {
    if (regions.length === 0) return;
    this.stale.push(...regions);
    this.texel = 0;
  }

  /** Reads a frame's share of the ground's mean height; the map follows once all of it is read. */
  readGround(): void {
    if (this.stale.length === 0) return;
    const end = performance.now() + GROUND_MS;
    const near = this.stale.map(({ centre, radius }) => ({ centre, cos: Math.cos(Math.min(Math.PI, radius / this.body.radius + 2 / GROUND)) }));
    const at = (face: number, x: number, y: number): Vec3 => cubeDirection(face, (x / GROUND) * 2 - 1, (y / GROUND) * 2 - 1);
    while (this.texel < this.ground.length) {
      const i = this.texel++;
      const face = Math.floor(i / GROUND ** 2), x = i % GROUND, y = Math.floor(i / GROUND) % GROUND;
      const middle = at(face, x + 0.5, y + 0.5);
      if (near.some(({ centre, cos }) => dot(middle, centre) >= cos)) {
        // Several samples, so that one peak or valley does not stand for the whole texel.
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += Math.max(0, this.heightAt(at(face, x + 0.25 + 0.5 * (k & 1), y + 0.25 + 0.5 * (k >> 1))));
        this.ground[i] = Math.min(255, Math.round((sum / 4 / BASE_SPAN) * 255));
      }
      if (i % 64 === 63 && performance.now() >= end) return;
    }
    this.device.queue.writeTexture({ texture: this.groundMap }, this.ground, { bytesPerRow: GROUND, rowsPerImage: GROUND }, [GROUND, GROUND, 6]);
    this.stale = [];
    this.texel = 0;
    this.queued = 3;
  }

  /**
   * Repaints a share of the map as the simulated time and the controls ask;
   * `spin` gives the angle from wind to surface coordinates for a drift, and `sun`
   * is the direction to it in surface axes. True once the whole map has been renewed.
   */
  update(simulated: number, sun: Vec3, spin: (drift: number) => number, encoder: GPUCommandEncoder): boolean {
    this.simulated = simulated;
    // Weather moves and ages by how far the winds have blown, so that a change of
    // their strength carries on from where everything is.
    const drift = this.drift;
    const step = Math.abs(drift - this.last);
    this.last = drift;
    const jumped = !(Math.abs(drift - this.painted) <= JUMP);
    // The clock can be set, or run, without the weather.
    const warm = warmest(sun);
    const turned = Math.hypot(warm[0] - this.warm[0], warm[1] - this.warm[1]) > SUN_STEP;
    if (jumped || (!this.sweeping && (turned || this.queued > 0 || Math.abs(drift - this.painted) >= STALE))) {
      this.hurried = turned;
      this.warm = warm;
      this.renewing = this.queued > 0;
      this.begin(drift, spin(drift), jumped ? 1 : this.queued > 1 ? 0.5 : 1);
      if (this.queued > 0) this.queued = jumped ? 0 : this.queued - 1;
    }
    if (!this.sweeping) return false;
    // Faster weather is repainted sooner, so that each correction stays small.
    let count = jumped ? BANDS : this.renewing || this.hurried ? 4 : Math.min(MOST_BANDS, Math.max(1, Math.ceil(step / 30)));
    for (; count > 0 && this.next < BANDS; count--) this.band(this.next++, encoder);
    if (this.next < BANDS) return false;
    this.sweeping = false;
    return true;
  }

  private begin(drift: number, angle: number, share: number): void {
    this.painted = drift;
    this.seasonPainted = this.seasonNow;
    this.share = share;
    this.next = 0;
    this.sweeping = true;
    const { seed, humidity, temperature, stability } = this.settingsNow;
    const s = this.sweep;
    s[0] = Math.cos(angle);
    s[1] = Math.sin(angle);
    const length = CYCLE_DAYS * this.body.day;
    // Two patterns half a cycle apart; the first is whole and at rest at time zero.
    for (let phase = 0; phase < 2; phase++) {
      const turns = drift / length + 0.5 * (1 - phase);
      const cycle = Math.floor(turns);
      const age = turns - cycle;
      s[2 + phase] = 1 - Math.abs(2 * age - 1);
      s[4 + phase] = (age - 0.5) * length;
      s[6 + phase] = ((cycle + 0.5 * phase + 0.7 * seed) * GOLDEN_ANGLE) % (2 * Math.PI);
    }
    s[8] = 1 / this.body.radius;
    s[9] = share;
    s[10] = this.fairAt(drift);
    // Moist air fills the sky sooner than dry air empties it.
    s[11] = Math.exp(-(humidity > 0 ? 1.2 : 0.7) * humidity);
    s[12] = stability;
    s[13] = temperature;
    s[14] = 1 + Math.min(0, humidity);
    s[15] = humidity;
    s.set(this.warm, 16);
    this.device.queue.writeBuffer(this.sweepBuffer, 0, s);
    this.systems.write(this.systemData, seed, drift, temperature, this.seasonNow);
    this.device.queue.writeBuffer(this.systemBuffer, 0, this.systemData);
  }

  private band(band: number, encoder: GPUCommandEncoder): void {
    const face = Math.floor(band / BANDS_PER_FACE);
    const row = (band % BANDS_PER_FACE) * BAND;
    if (this.share < 1) {
      encoder.copyTextureToTexture({ texture: this.map, origin: [0, row, face] }, { texture: this.scratch }, [WEATHER, BAND]);
    }
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.paint);
    this.dynamic[0] = band * 256;
    pass.setBindGroup(0, this.painting[face], this.dynamic);
    pass.dispatchWorkgroups(WEATHER / 8, BAND / 8);
    if (band % BANDS_PER_FACE === BANDS_PER_FACE - 1) {
      pass.setPipeline(this.reduce);
      for (let level = 1; level < WEATHER_LEVELS; level++) {
        const groups = Math.ceil((WEATHER >> level) / 8);
        pass.setBindGroup(0, this.reducing[face][level - 1]);
        pass.dispatchWorkgroups(groups, groups);
      }
    }
    pass.end();
  }

  /** The patterns that never change. */
  private bake(): [GPUTexture, GPUTexture] {
    const device = this.device;
    const module = device.createShaderModule({ label: "weather patterns", code: noiseSource + patternSource });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    const textures = ([["pattern_a", WEATHER], ["pattern_b", FIELDS]] as const).map(([entryPoint, size]) => {
      const texture = device.createTexture({
        size: [size, size, 6],
        format: "rgba8unorm",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
      });
      const pipeline = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint } });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: texture.createView({ dimension: "2d-array" }) }],
      }));
      pass.dispatchWorkgroups(size / 8, size / 8, 6);
      return texture;
    }) as [GPUTexture, GPUTexture];
    pass.end();
    device.queue.submit([encoder.finish()]);
    return textures;
  }

  /** Takes the settings' own fields only, from whatever carries them. */
  private apply(settings: WeatherSettings): void {
    this.settingsNow = Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, settings[key as keyof WeatherSettings]])) as unknown as WeatherSettings;
  }

  private load(json: Json): void {
    const saved = json as unknown as (WeatherSettings & { offset: number; windShift: number }) | null;
    if (saved) {
      const good = Object.entries({ ...DEFAULTS, offset: 0, windShift: 0 }).every(([key, normal]) => {
        const value = saved[key as keyof typeof saved];
        return typeof value === typeof normal && (typeof value !== "number" || Number.isFinite(value));
      });
      if (!good) throw new Error("bad weather");
    }
    this.apply(saved ?? DEFAULTS);
    this.offset = saved?.offset ?? 0;
    this.windShift = saved?.windShift ?? 0;
    this.painted = NaN;
    // The ground loaded before this may have another climate.
    this.sampleClimate();
  }
}

/** Direction of a cube-map texel in WebGPU's face order, as pattern.wgsl's face_dir. */
export function cubeDirection(face: number, u: number, v: number): Vec3 {
  const faces: Vec3[] = [[1, -v, -u], [-1, -v, u], [u, 1, v], [u, -1, -v], [u, -v, 1], [-u, -v, -1]];
  const [x, y, z] = faces[face];
  const k = 1 / Math.hypot(x, y, z);
  return [x * k, y * k, z * k];
}
