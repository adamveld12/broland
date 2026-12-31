/**
 * Where it rains, snows and flashes, how wet the ground is and how much fresh
 * snow lies, as a function of place, weather time, seed and the controls alone.
 * Rain follows from the weather map, broken up by showers a few kilometres wide.
 * The ground stores nothing over time: weather is taken to pass with the wind, so
 * what fell here hours ago is what falls now that far downwind.
 *
 * Rates are mm of water an hour, snow depths cm, wetness 0 to 1, heights metres
 * above the sea, times weather seconds, directions unit vectors in surface axes.
 *
 * CPU: `here` holds the values at the camera, a few frames late. `flashes` lists
 * single flashes around the camera.
 *
 * GPU: `wgsl` declares `struct precip_Params` and the functions below, but no
 * binding: the user declares in a group of its own, and binds
 *   var<uniform> precip_params: precip_Params;   // `buffer`, written by `update`
 *   var precip_weather: texture_cube<f32>;       // `weatherView`
 *   var precip_climate: texture_cube<f32>;       // `climateView`
 *   var precip_history: texture_cube<f32>;       // `historyView`
 *   var precip_sampler: sampler;                 // `sampler`
 *
 * fn precip_rate(d: vec3f, height: f32) -> f32          // mm/h
 * fn precip_snow_share(d: vec3f, height: f32) -> f32    // of what falls
 * fn precip_ground(d: vec3f, height: f32) -> vec2f      // wetness, fresh snow cm
 * fn precip_at(d: vec3f, height: f32) -> vec4f          // rate, snow share, wetness, cm
 * fn precip_lightning(d: vec3f) -> f32                  // flashes a minute within 10 km
 * fn precip_temperature(d: vec3f, height: f32) -> f32   // C, the day's mean
 */
import { windAngle } from "../clouds/field/index.ts";
import { bodyWgsl, type Body } from "../bodies/body.ts";
import type { Vec3, ViewState } from "../contracts.ts";
import { dot, normalize, rotate } from "../nav/math.ts";
import { EQUINOX, HEAT_WGSL, seasonAt } from "../weather/heat.ts";
import { cubeDirection, type Weather } from "../weather/index.ts";
import { snowShare } from "../weather/local.ts";
import localSource from "../weather/local.wgsl" with { type: "text" };
import type { Climate } from "../weather/systems.ts";
import type { Wind } from "../wind/index.ts";
import passesSource from "./passes.wgsl" with { type: "text" };
import source from "./precipitation.wgsl" with { type: "text" };

export interface Precipitating {
  /** mm of water an hour. */
  readonly rate: number;
  /** Share of it that is snow, 0 to 1. */
  readonly snow: number;
  /** Of the ground below, 0 to 1. */
  readonly wetness: number;
  /** Fresh snow on the ground below, cm, over what the terrain always has. */
  readonly depth: number;
  /** Flashes a minute within 10 km. */
  readonly lightning: number;
  /** Of the sky with cloud, 0 to 1. */
  readonly cover: number;
  /** Of the clouds, metres above the sea. */
  readonly base: number;
}

export interface Flash {
  /** Weather seconds. */
  readonly time: number;
  /** Surface axes, metres from the planet's centre. */
  readonly position: Vec3;
  /** 0 to 1. */
  readonly strength: number;
  /** Whether it strikes the ground or sea; the rest stay within the cloud. */
  readonly ground: boolean;
  /** 32 bits from which its shape and flicker follow. */
  readonly seed: number;
}

/** Texels of one face of the ground's history, about 40 km each, and of the climate. */
const HISTORY = 256;
const CLIMATE = 64;
const BAND = 16;
const BANDS = (6 * HISTORY) / BAND;
/** Seconds of wind after which the history is repainted, a band a frame. */
const STALE = 600;
/** A jump of the winds' clock past this is painted in one go. */
const JUMP = 3600;
/** Metres above the sea of the wind that carries the weather past. */
const CARRIED = 10;
/** Of the peak rate, the mean over an area of steady rain and of showers. */
const STEADY_SHARE = 0.75;
const SHOWER_SHARE = 0.16;
/** mm of water at which the stored sums end. */
const DEPTH_SPAN = 200;
/** Seconds of wind in which the showers are remade. */
const SHOWER_LIFE = 2400;
/** Lightning cells across a face, as fine as the weather map, and how many lie either side of the camera's. */
const CELLS = 512;
const REACH = 3;
const AROUND = (2 * REACH + 1) ** 2;
/** Above this many metres nothing falls around the camera, and up to this many lightning is looked for far below. */
const AIR = 50_000;
const SCOUTED = 4_000_000;
/** Of the cells looked at from high up, those kept because they flash most, and how far out they lie at most, radians. */
const KEPT = 24;
const SCOUT_REACH = 0.4;
/** The camera, the ground under it, and the cells. */
const ASKED = 2 + AROUND;
const PARAMS_FLOATS = 12;
/** Floats of one point and of its result. */
const POINT = 4;
const RESULT = 8;

interface Cell {
  readonly face: number;
  readonly x: number;
  readonly y: number;
}

interface Probe {
  readonly points: GPUBuffer;
  readonly results: GPUBuffer;
  readonly readback: GPUBuffer;
  readonly group: GPUBindGroup;
}

export class Precipitation {
  readonly wgsl: string;
  /** Holds one `precip_Params`. */
  readonly buffer: GPUBuffer;
  readonly weatherView: GPUTextureView;
  readonly climateView: GPUTextureView;
  readonly historyView: GPUTextureView;
  readonly sampler: GPUSampler;
  readonly gpuBytes: number;
  /** At the camera; null before the first answer and away from the air. */
  here: Precipitating | null = null;

  /** Of the air at the camera, C. */
  private temperature = 0;
  private readonly params = new Float32Array(PARAMS_FLOATS);
  private readonly climate: GPUTexture;
  private readonly climateData = new Uint8Array(6 * CLIMATE * CLIMATE * 2);
  private readonly paint: GPUComputePipeline;
  private readonly probe: GPUComputePipeline;
  private readonly bands: GPUBindGroup[];
  private readonly points = new Float32Array(ASKED * POINT);
  private readonly free: Probe[];
  private copied: { probe: Probe; cells: readonly Cell[]; high: boolean } | null = null;
  /** Cells looked at from high up so far, which spreads them. */
  private scouts = 0;
  /** The cells around the camera and the flashes a minute within 10 km of each. */
  private cells: readonly Cell[] = [];
  private readonly rates = new Float32Array(AROUND);
  private painted = NaN;
  /** The season when the history's last repaint began. */
  private season = EQUINOX;
  private next = BANDS;
  private dirty = false;
  private version = NaN;

  constructor(
    private readonly device: GPUDevice,
    private readonly body: Body,
    private readonly weather: Weather,
    wind: Wind,
    private readonly climateAt: Climate,
  ) {
    this.wgsl = HEAT_WGSL + source
      .replace("${STEADY_SHARE}", STEADY_SHARE.toFixed(3))
      .replace("${SHOWER_SHARE}", SHOWER_SHARE.toFixed(3))
      .replace("${DEPTH_SPAN}", DEPTH_SPAN.toFixed(1));
    const passes = passesSource.replace("${CARRIED}", CARRIED.toFixed(1)).replaceAll("${DEPTH_SPAN}", DEPTH_SPAN.toFixed(1));
    const module = device.createShaderModule({ label: "precipitation", code: bodyWgsl(body) + wind.wgsl + this.wgsl + localSource + passes });
    const pipeline = (entryPoint: string) => device.createComputePipeline({ layout: "auto", compute: { module, entryPoint } });
    this.paint = pipeline("history");
    this.probe = pipeline("probe");

    this.buffer = device.createBuffer({ size: PARAMS_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.climate = device.createTexture({
      size: [CLIMATE, CLIMATE, 6],
      format: "rg8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    const history = device.createTexture({
      size: [HISTORY, HISTORY, 6],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    this.weatherView = weather.map.createView({ dimension: "cube" });
    this.climateView = this.climate.createView({ dimension: "cube" });
    this.historyView = history.createView({ dimension: "cube" });
    this.sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });

    const slices = device.createBuffer({ size: BANDS * 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const relief = weather.groundMap.createView({ dimension: "cube" });
    const rows = history.createView({ dimension: "2d-array" });
    this.bands = Array.from({ length: BANDS }, (_, band) => {
      const perFace = HISTORY / BAND;
      device.queue.writeBuffer(slices, band * 256, new Uint32Array([(band % perFace) * BAND, Math.floor(band / perFace)]));
      return this.group(this.paint, [
        [0, { buffer: this.buffer }], [1, this.weatherView], [2, this.climateView], [3, this.sampler],
        [5, { buffer: wind.buffer }], [6, relief], [7, rows], [8, { buffer: slices, offset: band * 256, size: 8 }],
      ]);
    });
    this.free = Array.from({ length: 3 }, () => this.makeProbe(ASKED));
    this.gpuBytes = 4 * 6 * HISTORY ** 2 + this.climateData.byteLength + BANDS * 256 + PARAMS_FLOATS * 4
      + this.free.length * ASKED * (POINT + 2 * RESULT) * 4;
  }

  /**
   * Call once a frame, after the weather map's and the wind's: repaints a band of
   * the history when due and asks for the values around the camera, where the air
   * has `temperature`, C.
   */
  update(view: ViewState, encoder: GPUCommandEncoder, clouds: boolean, temperature: number): void {
    this.temperature = temperature;
    const weather = this.weather;
    if (weather.climateVersion !== this.version) {
      this.version = weather.climateVersion;
      this.sampleClimate();
    }
    const { temperature: warm, humidity } = weather.settings;
    const drift = weather.drift;
    const angle = windAngle(this.body.radius, drift);
    this.params.set([
      Math.cos(angle), Math.sin(angle), warm, clouds ? 1 : 0, (drift / SHOWER_LIFE) % 4096, humidity,
    ]);
    const season = weather.season;
    this.params.set([season.land, season.sea], 8);
    this.device.queue.writeBuffer(this.buffer, 0, this.params);

    // A change of controls or climate repaints the map over some frames; the history follows it whole.
    if (weather.repainting) this.dirty = true;
    const jumped = !(Math.abs(drift - this.painted) <= JUMP) || (this.dirty && !weather.repainting);
    // A new season differs by little, so it is painted a band a frame.
    if (jumped || (this.next === BANDS && (Math.abs(drift - this.painted) >= STALE || season !== this.season))) {
      this.painted = drift;
      this.season = season;
      this.next = 0;
      if (!weather.repainting) this.dirty = false;
    }
    if (this.next < BANDS) {
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.paint);
      for (let count = jumped ? BANDS : 1; count > 0; count--) {
        pass.setBindGroup(0, this.bands[this.next++]);
        pass.dispatchWorkgroups(HISTORY / 8, BAND / 8);
      }
      pass.end();
    }
    this.ask(view, encoder);
  }

  /** The flashes from `from` to `to` weather seconds around the camera, in order. */
  flashes(from: number, to: number): Flash[] {
    const found: Flash[] = [];
    const salt = this.weather.settings.seed + this.body.seed;
    this.cells.forEach(({ face, x, y }, i) => {
      if (this.rates[i] <= 0) return;
      const u = ((x + 0.5) / CELLS) * 2 - 1, v = ((y + 0.5) / CELLS) * 2 - 1;
      // The cell's area over that of a circle of 10 km.
      const share = (this.body.radius * (2 / CELLS)) ** 2 / (1 + u * u + v * v) ** 1.5 / (Math.PI * 10_000 ** 2);
      const chance = Math.min(1, (this.rates[i] / 60) * share);
      for (let second = Math.floor(from); second < to; second++) {
        const random = (k: number): number => hash(face * 8 + k, x, y, second, salt);
        if (random(0) >= chance) continue;
        const time = second + random(1);
        if (time < from || time >= to) continue;
        const q = cubeDirection(face, ((x + random(2)) / CELLS) * 2 - 1, ((y + random(3)) / CELLS) * 2 - 1);
        const angle = windAngle(this.body.radius, this.weather.driftAt(time));
        const c = Math.cos(angle), s = Math.sin(angle);
        const radius = this.body.radius + 2500 + 4500 * random(4);
        found.push({
          time,
          position: [(c * q[0] - s * q[1]) * radius, (s * q[0] + c * q[1]) * radius, q[2] * radius],
          strength: 0.3 + 0.7 * random(5) ** 2,
          ground: random(6) < 1 / 3,
          seed: Math.floor(random(7) * 2 ** 32),
        });
      }
    });
    return found.sort((a, b) => a.time - b.time);
  }

  /**
   * precip_temperature of precipitation.wgsl, C: the day's mean at a height above
   * the sea on land in this season, read from the same coarse map so that both
   * agree. Infinity before the first frame.
   */
  temperatureAt(dir: Vec3, height: number): number {
    if (Number.isNaN(this.version)) return Infinity;
    const { face, u, v } = cubeFace(dir);
    const x = ((u + 1) / 2) * CLIMATE - 0.5, y = ((v + 1) / 2) * CLIMATE - 0.5;
    const i = Math.floor(x), j = Math.floor(y);
    const texel = (a: number, b: number): number => {
      let f = face, p = a, q = b;
      // Past a face's edge this is a texel of the next face.
      if (a < 0 || b < 0 || a >= CLIMATE || b >= CLIMATE) {
        const next = cubeFace(cubeDirection(face, ((a + 0.5) / CLIMATE) * 2 - 1, ((b + 0.5) / CLIMATE) * 2 - 1));
        f = next.face;
        p = Math.min(CLIMATE - 1, Math.floor(((next.u + 1) / 2) * CLIMATE));
        q = Math.min(CLIMATE - 1, Math.floor(((next.v + 1) / 2) * CLIMATE));
      }
      return this.climateData[2 * ((f * CLIMATE + q) * CLIMATE + p)];
    };
    const s = x - i, t = y - j;
    const low = texel(i, j) * (1 - s) + texel(i + 1, j) * s;
    const high = texel(i, j + 1) * (1 - s) + texel(i + 1, j + 1) * s;
    const sea = ((low * (1 - t) + high * t) / 255) * 100 - 50;
    return sea + seasonAt(dir[2], 1, this.weather.season)
      - 0.0065 * Math.min(11_000, Math.max(0, height)) + this.weather.settings.temperature;
  }

  /**
   * The place with the heaviest rain now among land in the direction of `sun`,
   * or failing that anywhere on land; null if it rains on none.
   */
  async rainyPlace(heightAt: (dir: Vec3) => number, sun: Vec3): Promise<Vec3 | null> {
    const places: Vec3[] = [];
    const heights: number[] = [];
    for (let i = 0; i < 20_000; i++) {
      // Spread evenly over the sphere.
      const z = 1 - (i + 0.5) / 10_000, turn = i * 2.39996323, flat = Math.sqrt(1 - z * z);
      const dir: Vec3 = [flat * Math.cos(turn), flat * Math.sin(turn), z];
      const height = heightAt(dir);
      if (height > 2) {
        places.push(dir);
        heights.push(height);
      }
    }
    const results = await this.survey(places, heights);
    const sunward = normalize(sun);
    let best: Vec3 | null = null, most = 0;
    places.forEach((dir, i) => {
      const rate = results[i * RESULT], snow = results[i * RESULT + 1];
      // Rain rather than snow, and by day if there is any such.
      const score = rate * (1 - snow) * (dot(dir, sunward) > 0.3 ? 1000 : 1);
      if (score > most) {
        best = dir;
        most = score;
      }
    });
    return best;
  }

  /**
   * The place with the most flashes and rain rather than snow now, by day and on
   * land if there is any such; null if there is none anywhere.
   */
  async stormyPlace(heightAt: (dir: Vec3) => number, sun: Vec3): Promise<Vec3 | null> {
    const sunward = normalize(sun);
    const worth = (dir: Vec3): number => {
      const height = heightAt(dir);
      // High mountains stand in the cloud.
      return (dot(dir, sunward) > 0.2 ? 1000 : 1) * (height > 2 && height < 1000 ? 30 : 1);
    };
    // Evenly over the sphere, then every 2 km around the best of those.
    const coarse = Array.from({ length: 60_000 }, (_, i): Vec3 => {
      const z = 1 - (i + 0.5) / 30_000, turn = i * 2.39996323, flat = Math.sqrt(1 - z * z);
      return [flat * Math.cos(turn), flat * Math.sin(turn), z];
    });
    const rough = await this.most(coarse, worth);
    if (!rough) return null;
    const step = 2000 / this.body.radius;
    const around = Array.from({ length: 61 * 61 }, (_, i): Vec3 => {
      const x = (i % 61) - 30, y = Math.floor(i / 61) - 30;
      const east = normalize([-rough[1], rough[0], 0]);
      return normalize([
        rough[0] + step * (x * east[0] - y * rough[2] * east[1]),
        rough[1] + step * (x * east[1] + y * rough[2] * east[0]),
        rough[2] + step * y * (rough[0] * east[1] - rough[1] * east[0]),
      ]);
    });
    return this.most(around, worth);
  }

  private async most(places: readonly Vec3[], worth: (dir: Vec3) => number): Promise<Vec3 | null> {
    const results = await this.survey(places);
    let best: Vec3 | null = null, most = 0;
    places.forEach((dir, i) => {
      const flashes = results[i * RESULT + 4] * (1 - results[i * RESULT + 1]);
      const score = flashes > 0 ? flashes * worth(dir) : 0;
      if (score > most) {
        best = dir;
        most = score;
      }
    });
    return best;
  }

  /** Of the sky with cloud, 0 to 1, over each of these places. */
  async coverOver(places: readonly Vec3[]): Promise<number[]> {
    const results = await this.survey(places);
    return places.map((_, i) => results[i * RESULT + 6]);
  }

  /** The probe's results at many points at once, at sea level or at `heights`. */
  private async survey(places: readonly Vec3[], heights?: readonly number[]): Promise<Float32Array> {
    const probe = this.makeProbe(places.length);
    this.device.queue.writeBuffer(probe.points, 0, new Float32Array(places.flatMap((dir, i) => [...dir, heights?.[i] ?? 0])));
    const encoder = this.device.createCommandEncoder();
    this.run(probe, places.length, encoder);
    this.device.queue.submit([encoder.finish()]);
    await probe.readback.mapAsync(GPUMapMode.READ);
    const results = new Float32Array(probe.readback.getMappedRange().slice(0));
    for (const buffer of [probe.points, probe.results, probe.readback]) buffer.destroy();
    return results;
  }

  private ask(view: ViewState, encoder: GPUCommandEncoder): void {
    const { altitudeSea, altitudeGround } = view;
    const altitude = altitudeSea ?? Infinity;
    if (altitude > AIR) this.here = null;
    if (altitude > SCOUTED) {
      this.cells = [];
      return;
    }
    const probe = this.free.pop();
    if (!probe) return;
    const up = normalize(view.surfacePos);
    const ground = altitudeGround === null ? 0 : Math.max(0, altitude - altitudeGround);
    const cells = altitude > AIR ? this.scout(view, up, altitude) : this.around(up);
    this.points.set([...up, altitude, ...up, ground]);
    const angle = windAngle(this.body.radius, this.weather.drift);
    const c = Math.cos(angle), s = Math.sin(angle);
    cells.forEach(({ face, x, y }, i) => {
      const q = cubeDirection(face, ((x + 0.5) / CELLS) * 2 - 1, ((y + 0.5) / CELLS) * 2 - 1);
      this.points.set([c * q[0] - s * q[1], s * q[0] + c * q[1], q[2], 0], (i + 2) * POINT);
    });
    this.device.queue.writeBuffer(probe.points, 0, this.points);
    this.run(probe, 2 + cells.length, encoder);
    this.copied = { probe, cells, high: altitude > AIR };
  }

  /** Maps the last update's copy. Call once its encoder has been submitted. */
  collect(): void {
    const copied = this.copied;
    if (!copied) return;
    this.copied = null;
    const { probe, cells, high } = copied;
    probe.readback.mapAsync(GPUMapMode.READ).then(
      () => {
        const results = new Float32Array(probe.readback.getMappedRange());
        // What falls is the camera's, the wetness and lying snow the ground's.
        this.here = high ? null : {
          rate: results[0], snow: snowShare(this.temperature),
          wetness: results[RESULT + 2], depth: results[RESULT + 3], lightning: results[4],
          cover: results[6], base: results[7],
        };
        this.cells = cells;
        for (let i = 0; i < cells.length; i++) this.rates[i] = results[(i + 2) * RESULT + 4];
        probe.readback.unmap();
        this.free.push(probe);
      },
      // Mapping fails only when the device is lost, which is reported elsewhere.
      () => {},
    );
  }

  /**
   * From high up: the cells that flashed most when last asked, and others spread
   * over what the camera sees, so that in a second or two the storms there are found.
   */
  private scout(view: ViewState, up: Vec3, altitude: number): Cell[] {
    const angle = windAngle(this.body.radius, this.weather.drift);
    const c = Math.cos(angle), s = Math.sin(angle);
    const inWind = (v: Vec3): Vec3 => [c * v[0] + s * v[1], c * v[1] - s * v[0], v[2]];
    const [x, y, z] = inWind(up);
    const forward = inWind(rotate(view.orientation, [0, 0, -1]));
    const horizon = Math.acos(this.body.radius / (this.body.radius + altitude));
    const reach = Math.min(SCOUT_REACH, horizon);
    const height = 1 + altitude / this.body.radius;
    const inSight = ({ face, x: i, y: j }: Cell): boolean => {
      const d = cubeDirection(face, ((i + 0.5) / CELLS) * 2 - 1, ((j + 0.5) / CELLS) * 2 - 1);
      const to = normalize([d[0] - x * height, d[1] - y * height, d[2] - z * height]);
      return dot(d, [x, y, z]) > Math.cos(horizon) && dot(to, forward) > Math.cos(0.75 * view.fovY);
    };
    const found = new Map<string, Cell>();
    this.cells.map((cell, i) => ({ cell, rate: this.rates[i] }))
      .filter(({ cell, rate }) => rate > 0 && inSight(cell))
      .sort((a, b) => b.rate - a.rate)
      .slice(0, KEPT)
      .forEach(({ cell }) => found.set(`${cell.face} ${cell.x} ${cell.y}`, cell));
    const flat = Math.hypot(x, y) || 1;
    const east: Vec3 = [-y / flat, x / flat, 0];
    const north: Vec3 = [-z * east[1], z * east[0], x * east[1] - y * east[0]];
    for (let tries = 0; found.size < AROUND && tries < 20 * AROUND; tries++) {
      const n = ++this.scouts;
      const r = Math.sin(reach) * Math.sqrt((n * 0.7548776662) % 1), turn = 2 * Math.PI * ((n * 0.5698402910) % 1);
      const e = r * Math.cos(turn), f = r * Math.sin(turn), h = Math.sqrt(1 - r * r);
      const cell = cellOf([x * h + east[0] * e + north[0] * f, y * h + east[1] * e + north[1] * f, z * h + north[2] * f]);
      if (inSight(cell)) found.set(`${cell.face} ${cell.x} ${cell.y}`, cell);
    }
    return [...found.values()];
  }

  /** The lightning cells around a surface direction, in wind coordinates, nearest first. */
  private around([x, y, z]: Vec3): Cell[] {
    const angle = windAngle(this.body.radius, this.weather.drift);
    const c = Math.cos(angle), s = Math.sin(angle);
    const home = cellOf([c * x + s * y, c * y - s * x, z]);
    const found = new Map<string, Cell>();
    for (let ring = 0; ring <= REACH; ring++) {
      for (let dy = -ring; dy <= ring; dy++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          // Past a face's edge this is a cell of the next face.
          const cell = cellOf(cubeDirection(home.face, ((home.x + dx + 0.5) / CELLS) * 2 - 1, ((home.y + dy + 0.5) / CELLS) * 2 - 1));
          found.set(`${cell.face} ${cell.x} ${cell.y}`, cell);
        }
      }
    }
    return [...found.values()];
  }

  private sampleClimate(): void {
    let at = 0;
    for (let face = 0; face < 6; face++) {
      for (let y = 0; y < CLIMATE; y++) {
        for (let x = 0; x < CLIMATE; x++) {
          const dir = cubeDirection(face, ((x + 0.5) / CLIMATE) * 2 - 1, ((y + 0.5) / CLIMATE) * 2 - 1);
          const { temperature, moisture } = this.climateAt(dir, 0);
          this.climateData[at++] = Math.round(Math.min(1, Math.max(0, (temperature + 50) / 100)) * 255);
          this.climateData[at++] = Math.round(moisture * 255);
        }
      }
    }
    this.device.queue.writeTexture({ texture: this.climate }, this.climateData, { bytesPerRow: CLIMATE * 2, rowsPerImage: CLIMATE }, [CLIMATE, CLIMATE, 6]);
    this.dirty = true;
  }

  private group(pipeline: GPUComputePipeline, entries: [number, GPUBindingResource][]): GPUBindGroup {
    return this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: entries.map(([binding, resource]) => ({ binding, resource })),
    });
  }

  private makeProbe(count: number): Probe {
    const buffer = (floats: number, usage: number) => this.device.createBuffer({ size: count * floats * 4, usage });
    const points = buffer(POINT, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    const results = buffer(RESULT, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const readback = buffer(RESULT, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    const group = this.group(this.probe, [
      [0, { buffer: this.buffer }], [1, this.weatherView], [2, this.climateView], [3, this.sampler],
      [4, this.historyView], [9, { buffer: points }], [10, { buffer: results }],
    ]);
    return { points, results, readback, group };
  }

  private run(probe: Probe, count: number, encoder: GPUCommandEncoder): void {
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.probe);
    pass.setBindGroup(0, probe.group);
    pass.dispatchWorkgroups(Math.ceil(count / 64));
    pass.end();
    encoder.copyBufferToBuffer(probe.results, 0, probe.readback, 0, count * RESULT * 4);
  }
}

/** The face a direction lies on and where on it, -1 to 1: the inverse of cubeDirection. */
function cubeFace([x, y, z]: Vec3): { face: number; u: number; v: number } {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  const [face, u, v] = ax >= ay && ax >= az
    ? (x > 0 ? [0, -z / ax, -y / ax] : [1, z / ax, -y / ax])
    : ay >= az
      ? (y > 0 ? [2, x / ay, z / ay] : [3, x / ay, -z / ay])
      : (z > 0 ? [4, x / az, -y / az] : [5, -x / az, -y / az]);
  return { face, u, v };
}

/** The lightning cell that a direction lies in. */
function cellOf(dir: Vec3): Cell {
  const { face, u, v } = cubeFace(dir);
  const index = (t: number): number => Math.min(CELLS - 1, Math.max(0, Math.floor(((t + 1) / 2) * CELLS)));
  return { face, x: index(u), y: index(v) };
}

/** 0 to 1 from five integers. */
function hash(a: number, b: number, c: number, d: number, salt: number): number {
  let h = Math.imul(a, 0x8da6b343) ^ Math.imul(b, 0xd8163841) ^ Math.imul(c, 0xcb1ab31f) ^ Math.imul(d, 0x165667b1) ^ Math.imul(salt, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}
