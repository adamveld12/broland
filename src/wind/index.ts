/**
 * One wind for everything that moves with the air, in metres a second in surface
 * axes: the slope of the air's pressure (weather/pressure.ts) balanced against
 * the planet's turning and the ground's friction, the thermal wind that grows
 * into a jet aloft, gusts, and on the CPU the lift and shelter of the ground.
 * It is a function of place, height, weather time, season, seed and the controls
 * alone. Heights are metres above the sea.
 *
 * CPU: `at` and `local`. A look back with `secondsAgo` (weather seconds) takes
 * the controls as they are now.
 *
 * GPU: `wgsl` declares `struct wind_Params` and the functions below, with the
 * pressure's, and needs `bodyWgsl` before it, once a module. It declares no
 * binding: the user declares `var<uniform> wind_params: wind_Params` in a group
 * of its own and binds `buffer`, which `update` writes each frame. `d` is the
 * unit direction of a point in surface axes, `offset` the point minus the camera
 * in metres, `ground` the terrain's height under it (0 or less over the sea).
 *
 * // The smooth wind over the sea, and over ground of a given height.
 * fn wind_mean(d: vec3f, altitude: f32) -> vec3f
 * fn wind_mean_over(d: vec3f, altitude: f32, ground: f32) -> vec3f
 * // The turbulent part alone, and both together.
 * fn wind_gust(d: vec3f, altitude: f32, offset: vec3f, ground: f32) -> vec3f
 * fn wind_at(d: vec3f, altitude: f32, offset: vec3f, ground: f32) -> vec3f
 */
import { gravityOf, type Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { smoothstep } from "../planet/biomes.ts";
import type { Air } from "../sky/air.ts";
import { contrastAt, SWING_LAND } from "../weather/heat.ts";
import { START, type Weather } from "../weather/index.ts";
import { CENTRE, DENSITY, newSlope, NORMAL, Pressure, spinAt, withPressure } from "../weather/pressure.ts";
import { LOWS, SYSTEMS } from "../weather/systems.ts";
import source from "./wind.wgsl" with { type: "text" };

export interface WindOptions {
  /** Weather seconds before now. */
  readonly secondsAgo?: number;
  /** False for the smooth wind alone. */
  readonly gusts?: boolean;
  /** False to take the point as over open sea: no land, slopes or shelter. */
  readonly terrain?: boolean;
}

type Out = [number, number, number];

/** The wind at 1 km over that at 10 m above the sea: the log profile's. */
const GRADIENT = Math.log(1000 / 0.0002) / Math.log(10 / 0.0002);
/** 1/s: how fast friction takes the wind, at the ground of sea and land, and above it. */
const SEA_RUB = 2.5e-5;
const LAND_RUB = 6e-5;
const FREE_RUB = 1.5e-5;
/** Temperature of the middle of the air, for the thermal wind. */
const AIR_KELVIN = 260;
/** Lattice spacings of the gusts, metres and seconds, and their shares. */
const CELLS = [2000, 500, 150] as const;
const PERIODS = [90, 30, 10] as const;
const AMPLITUDES = [1, 0.65, 0.35] as const;
/** Seconds a phase of gusts is carried before another takes its place. */
const CARRY = 600;
/** Makes the noise's root-mean-square length along the ground 1. */
const NORM = 2.1;
/** Metres either side along the wind at which the ground's slope is read. */
const REACH = 750;
/** Metres above the ground at which it no longer shapes the wind. */
const LIFTED = 1500;
/** Wind at sea that counts as a storm's. */
const STORMY = 15;

/** Words of wind_Params: the centres, two rows of numbers, the salts and three octaves. */
const ROWS = SYSTEMS * CENTRE;
const SALTS = ROWS + 8;
const OCTAVES = ROWS + 12;
const WORDS = OCTAVES + 3 * 8;

const corner = new Float64Array(3);

function hash(x: number, y: number, z: number, t: number, salt: number): void {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f) ^ Math.imul(t, 0x165667b1) ^ salt;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39);
  h ^= h >>> 16;
  corner[0] = (h & 1023) / 511.5 - 1;
  corner[1] = ((h >>> 10) & 1023) / 511.5 - 1;
  corner[2] = ((h >>> 20) & 1023) / 511.5 - 1;
}

/** Adds `share` of value noise on a lattice of space and time, as wind_noise. */
function addNoise(out: Float64Array, x: number, y: number, z: number, t: number, salt: number, share: number): void {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), it = Math.floor(t);
  const fx = x - ix, fy = y - iy, fz = z - iz, ft = t - it;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), sz = fz * fz * (3 - 2 * fz), st = ft * ft * (3 - 2 * ft);
  for (let i = 0; i < 16; i++) {
    const a = i & 1, b = (i >> 1) & 1, c = (i >> 2) & 1, e = i >> 3;
    hash(ix + a, iy + b, iz + c, it + e, salt);
    const w = share * (a ? sx : 1 - sx) * (b ? sy : 1 - sy) * (c ? sz : 1 - sz) * (e ? st : 1 - st);
    out[0] += w * corner[0];
    out[1] += w * corner[1];
    out[2] += w * corner[2];
  }
}

export class Wind {
  readonly wgsl: string;
  /** Holds one `wind_Params`. */
  readonly buffer: GPUBuffer;
  private readonly data = new ArrayBuffer(WORDS * 4);
  private readonly floats = new Float32Array(this.data);
  private readonly ints = new Int32Array(this.data);

  private readonly pressure: Pressure;
  private readonly slope = newSlope();

  private readonly mean = new Float64Array(3);
  private readonly carry = new Float64Array(3);
  private readonly noise = new Float64Array(3);
  private readonly sample: Out = [0, 0, 0];
  private readonly probe: Out = [0, 0, 0];
  /** Metres a second of one unit of gust noise, at the last `flow`. */
  private gust = 0;

  constructor(
    private readonly device: GPUDevice,
    private readonly body: Body,
    private readonly weather: Pick<Weather, "settings" | "season" | "time" | "driftAt" | "fairAt" | "systems">,
    private readonly air: Pick<Air, "settings">,
    private readonly heightAt: (dir: Vec3) => number,
  ) {
    this.pressure = new Pressure(body, weather);
    this.wgsl = withPressure(body, source
      .replaceAll("${SYSTEMS}", String(SYSTEMS))
      .replace("${START}", START.join(", "))
      .replace("${SWING_LAND}", SWING_LAND.toFixed(1))
      .replaceAll("${DENSITY}", DENSITY.toFixed(3))
      .replaceAll("${SEA_RUB}", String(SEA_RUB))
      .replace("${LAND_RUB}", String(LAND_RUB))
      .replaceAll("${FREE_RUB}", String(FREE_RUB))
      .replace("${AIR_KELVIN}", AIR_KELVIN.toFixed(1))
      .replace("${GRADIENT}", GRADIENT.toFixed(6))
      .replace("${NORM}", NORM.toFixed(3))
      .replace("${CELLS}", CELLS.map((c) => c.toFixed(1)).join(", "))
      .replace("${AMPLITUDES}", AMPLITUDES.map((a) => a.toFixed(3)).join(", ")));
    this.buffer = device.createBuffer({ size: WORDS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  /** Factor on every speed: the wind setting, and nothing without air. */
  private get scale(): number {
    return this.weather.settings.wind * Math.min(1, this.air.settings.density / 0.02);
  }

  /** Metres above the sea where the wind ends. */
  private get top(): number {
    return Math.min(50_000, this.air.settings.height * 500);
  }

  /** The wind at a unit direction in surface axes, in those axes. */
  at(dir: Vec3, altitude: number, options?: WindOptions, out: Out = [0, 0, 0]): Out {
    const time = this.weather.time - (options?.secondsAgo ?? 0);
    const drift = this.weather.driftAt(time);
    this.pressure.prepare(drift);
    const terrain = options?.terrain !== false;
    const ground = terrain ? this.heightAt(dir) : 0;
    this.flow(dir, altitude, ground, this.weather.fairAt(drift));
    const mean = this.mean;
    const above = altitude - Math.max(ground, 0);

    let shelter = 1, lift = 0;
    const near = 1 - smoothstep(0, LIFTED, above);
    const along = mean[0] * dir[0] + mean[1] * dir[1] + mean[2] * dir[2];
    const hx = mean[0] - along * dir[0], hy = mean[1] - along * dir[1], hz = mean[2] - along * dir[2];
    const speed = Math.hypot(hx, hy, hz);
    if (terrain && near > 0 && speed > 0) {
      const step = REACH / this.body.radius / speed;
      const upwind = this.groundAt(dir[0] - hx * step, dir[1] - hy * step, dir[2] - hz * step);
      const downwind = this.groundAt(dir[0] + hx * step, dir[1] + hy * step, dir[2] + hz * step);
      // Air goes up the windward side and down behind, and slackens close behind steep ground.
      lift = speed * near * Math.min(0.5, Math.max(-0.5, (downwind - upwind) / (2 * REACH)));
      shelter = 1 - 0.5 * near * smoothstep(0.05, 0.35, (upwind - altitude) / REACH);
    }
    out[0] = mean[0] * shelter + lift * dir[0];
    out[1] = mean[1] * shelter + lift * dir[1];
    out[2] = mean[2] * shelter + lift * dir[2];
    if (options?.gusts !== false && this.gust > 0) this.addGust(dir, altitude, above, time, shelter, out);
    return out;
  }

  /** `at` as east, north and up. */
  local(dir: Vec3, altitude: number, options?: WindOptions, out: Out = [0, 0, 0]): Out {
    const v = this.at(dir, altitude, options, this.sample);
    const [x, y, z] = dir;
    const flat = Math.hypot(x, y);
    const ex = flat > 1e-9 ? -y / flat : 0, ey = flat > 1e-9 ? x / flat : 1;
    out[0] = v[0] * ex + v[1] * ey;
    out[1] = -v[0] * z * ey + v[1] * z * ex + v[2] * (x * ey - y * ex);
    out[2] = v[0] * x + v[1] * y + v[2] * z;
    return out;
  }

  /** Writes `buffer` for a camera at a surface position. */
  update(camera: Vec3): void {
    const time = this.weather.time;
    const drift = this.weather.driftAt(time);
    this.pressure.prepare(drift);
    const f = this.floats, i = this.ints;
    f.set(this.pressure.table, 0);
    f[ROWS] = this.scale;
    f[ROWS + 1] = this.top;
    f[ROWS + 2] = this.weather.fairAt(drift);
    f[ROWS + 3] = this.pressure.shift;
    f[ROWS + 10] = this.weather.season.land;
    for (let k = 0; k < 2; k++) {
      const turns = time / CARRY + 0.5 * k;
      const part = turns - Math.floor(turns);
      f[ROWS + 4 + k] = (part - 0.5) * CARRY;
      f[ROWS + 6 + k] = 1 - Math.abs(2 * part - 1);
      i[SALTS + k] = this.salt(Math.floor(turns), k);
    }
    for (let o = 0; o < 3; o++) {
      const at = OCTAVES + 8 * o;
      for (let c = 0; c < 3; c++) {
        const x = camera[c] / CELLS[o];
        i[at + c] = Math.floor(x);
        f[at + 4 + c] = x - Math.floor(x);
      }
      const t = time / PERIODS[o];
      i[at + 3] = Math.floor(t);
      f[at + 7] = t - Math.floor(t);
    }
    this.device.queue.writeBuffer(this.buffer, 0, this.data);
  }

  /** hPa at sea level there now. */
  pressureAt(dir: Vec3): number {
    const drift = this.weather.driftAt(this.weather.time);
    this.pressure.prepare(drift);
    return NORMAL + this.pressure.at(dir, this.weight(dir, this.weather.fairAt(drift)));
  }

  /**
   * A unit direction over deep open water in the strong ring of the deepest
   * low with a storm's wind there, on its windiest side; failing that, the
   * windiest such place of any low, or null in a calm.
   */
  stormAtSea(): Vec3 | null {
    this.pressure.prepare(this.weather.driftAt(this.weather.time));
    const table = this.pressure.table;
    const lows = Array.from({ length: LOWS }, (_, i) => i * CENTRE).sort((a, b) => table[a + 4] - table[b + 4]);
    let best: Vec3 | null = null, windiest = 0;
    for (const low of lows) {
      const [x, y, z, inverseReach] = table.subarray(low, low + 4);
      // The wind is strongest at 0.3 of the reach.
      const ring = 0.3 / inverseReach;
      const flat = Math.hypot(x, y);
      const ex = -y / flat, ey = x / flat;
      for (let k = 0; k < 16; k++) {
        const angle = (k * Math.PI) / 8;
        const e = ring * Math.cos(angle), n = ring * Math.sin(angle);
        const px = x + e * ex - n * z * ey, py = y + e * ey + n * z * ex, pz = z + n * flat;
        const l = Math.hypot(px, py, pz);
        const dir: Vec3 = [px / l, py / l, pz / l];
        const speed = Math.hypot(...this.at(dir, 10, { gusts: false, terrain: false }, this.sample));
        if (speed > windiest && this.openSea(dir)) {
          best = dir;
          windiest = speed;
        }
      }
      if (windiest >= STORMY) break;
    }
    return best;
  }

  private openSea([x, y, z]: Vec3): boolean {
    if (this.heightAt([x, y, z]) > -500) return false;
    const away = 50_000 / this.body.radius;
    return [[away, 0, 0], [-away, 0, 0], [0, away, 0], [0, -away, 0], [0, 0, away], [0, 0, -away]].every(([a, b, c]) => {
      const l = Math.hypot(x + a, y + b, z + c);
      return this.heightAt([(x + a) / l, (y + b) / l, (z + c) / l]) < -20;
    });
  }

  /** The ground's height, at least sea level, towards a vector of any length. */
  private groundAt(x: number, y: number, z: number): number {
    const l = Math.hypot(x, y, z);
    const p = this.probe;
    p[0] = x / l;
    p[1] = y / l;
    p[2] = z / l;
    return Math.max(0, this.heightAt(p));
  }

  /** How much of the centres' depth the point feels: the player's start is spared them for a while. */
  private weight([x, y, z]: Vec3, fair: number): number {
    return fair > 0 ? 1 - fair * (1 - smoothstep(0.08, 0.16, Math.hypot(x - START[0], y - START[1], z - START[2]))) : 1;
  }

  /** As wind_thermal. */
  private thermal(z: number, altitude: number): number {
    const f = Math.abs(spinAt(this.body, z));
    const gradient = (contrastAt(z, 0.4, this.weather.season) * 180) / Math.PI / this.body.radius;
    const height = Math.min(11_000, Math.max(1000, altitude)) - 1000;
    // Friction stands in where the turning is too weak, and it dies out towards the equator.
    return (((gravityOf(this.body) / AIR_KELVIN) * gradient * f) / (f * f + FREE_RUB * FREE_RUB)) * height
      * smoothstep(0, 0.26, Math.abs(z));
  }

  /** As wind_flow: fills `mean`, `carry` and `gust`. */
  private flow(dir: Vec3, altitude: number, ground: number, fair: number): void {
    const [x, y, z] = dir;
    const land = smoothstep(0, 100, ground);
    const above = altitude - Math.max(ground, 0);
    const z0 = Math.exp(Math.log(0.0002) + (Math.log(0.1) - Math.log(0.0002)) * land);
    // The log profile, 1 at 1 km above the ground.
    const surface = Math.log(Math.min(1000, Math.max(1, above)) / z0) / Math.log(1000 / z0);
    const top = this.top;
    const fade = 1 - smoothstep(0.24 * top, top, altitude);
    const { rise, turn, storm } = this.pressure.slope(dir, this.weight(dir, fair), this.slope);
    const groundRub = SEA_RUB + (LAND_RUB - SEA_RUB) * land;
    const rub = groundRub + (FREE_RUB - groundRub) * smoothstep(200, 2000, above);
    // The wind of the slope at the ground weakens aloft, where the thermal wind takes over.
    const low = 1 - 0.5 * smoothstep(1000, 10000, altitude);
    const flat = Math.max(Math.hypot(x, y), 1e-6);
    const u = this.thermal(z, altitude);

    // wind_balance: across the slope as the planet turns it, and down it as friction lets it.
    const [rx, ry, rz] = rise;
    const ax = y * rz - z * ry, ay = z * rx - x * rz, az = x * ry - y * rx;
    const k = low / DENSITY / (turn * turn + rub * rub);
    const scale = this.scale, over = surface * fade * scale;
    const mean = this.mean, carry = this.carry;
    mean[0] = ((turn * ax - rub * rx) * k - (y / flat) * u) * over;
    mean[1] = ((turn * ay - rub * ry) * k + (x / flat) * u) * over;
    mean[2] = (turn * az - rub * rz) * k * over;
    const c = scale / GRADIENT / DENSITY / (turn * turn + SEA_RUB * SEA_RUB);
    carry[0] = (turn * ax - SEA_RUB * rx) * c;
    carry[1] = (turn * ay - SEA_RUB * ry) * c;
    carry[2] = (turn * az - SEA_RUB * rz) * c;
    const intensity = (0.12 + 0.06 * land + 0.05 * storm) * (1 - 0.75 * smoothstep(500, 3000, above));
    this.gust = intensity * Math.hypot(mean[0], mean[1], mean[2]) * NORM;
  }

  private salt(cycle: number, phase: number): number {
    return Math.imul(2 * cycle + phase, 0x9e3779b1) ^ Math.imul(this.weather.settings.seed + this.body.seed, 0x85ebca6b);
  }

  private addGust(dir: Vec3, altitude: number, above: number, time: number, shelter: number, out: Out): void {
    const noise = this.noise, carry = this.carry;
    noise.fill(0);
    const radius = this.body.radius + altitude;
    let total = 0;
    for (let k = 0; k < 2; k++) {
      const turns = time / CARRY + 0.5 * k;
      const cycle = Math.floor(turns);
      const part = turns - cycle;
      const weight = 1 - Math.abs(2 * part - 1);
      total += weight * weight;
      if (weight <= 0) continue;
      const age = (part - 0.5) * CARRY;
      const x = dir[0] * radius - carry[0] * age, y = dir[1] * radius - carry[1] * age, z = dir[2] * radius - carry[2] * age;
      const salt = this.salt(cycle, k);
      for (let o = 0; o < 3; o++) {
        const cell = CELLS[o];
        addNoise(noise, x / cell, y / cell, z / cell, time / PERIODS[o], salt ^ Math.imul(o, 0x632be5ab), weight * AMPLITUDES[o]);
      }
    }
    const k = (this.gust * shelter) / Math.sqrt(total);
    const gx = noise[0] * k, gy = noise[1] * k, gz = noise[2] * k;
    // Less up and down than sideways, and none of that at the ground.
    const radial = (gx * dir[0] + gy * dir[1] + gz * dir[2]) * (1 - 0.4 * smoothstep(0, 30, above));
    out[0] += gx - radial * dir[0];
    out[1] += gy - radial * dir[1];
    out[2] += gz - radial * dir[2];
  }
}
