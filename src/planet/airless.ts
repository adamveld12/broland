// The land of a world without air. `ground` mirrors airless_ground in
// airless.wgsl, formula for formula, so that what is walked on is what is drawn.

import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { CALM, HEIGHT } from "../paint/channels.ts";
import type { PaintStore } from "../paint/store.ts";
import type { GroundEdges } from "../vector/snapshot.ts";
import type { GroundField } from "./terrain.ts";
import { smoothstep } from "./biomes.ts";
import shader from "./airless.wgsl" with { type: "text" };
import { hash, makeOctave, sample, type Octave } from "./noise.ts";
import terrainShader from "./terrain.wgsl" with { type: "text" };

/** The shader, with the hash and gradient helpers it shares with terrain.wgsl. Put `bodyWgsl` before it. */
export const airlessCode = (body: Body): string =>
  `const airless_MIN_HEIGHT = ${body.minHeight.toFixed(1)};\nconst airless_MAX_HEIGHT = ${body.maxHeight.toFixed(1)};\n` +
  terrainShader.slice(terrainShader.indexOf("fn hash("), terrainShader.indexOf("fn noise(")) +
  shader;

const BASINS = 12;
const YOUNG = 8;
const NOISES = 24;
const LEVELS = 20;
const LEVEL_NOISE = 4;
const LARGEST_NOISE = 1_600_000;
const LARGEST_CELL = 560_000;
/** Share of the sphere under maria. */
const MARE_SHARE = 0.16;

const HEADER = 16;
const BASIN_AT = HEADER;
const YOUNG_AT = BASIN_AT + BASINS * 8;
const NOISE_AT = YOUNG_AT + YOUNG * 12;
const LEVEL_AT = NOISE_AT + NOISES * 8;
/** Bytes of `airless_Tile`. */
export const AIRLESS_TILE_BYTES = (LEVEL_AT + LEVELS * 8) * 4;

interface Basin {
  readonly at: Vec3;
  readonly radius: number;
  readonly depth: number;
  readonly flooded: boolean;
}

interface Young {
  readonly at: Vec3;
  readonly east: Vec3;
  readonly north: Vec3;
  readonly radius: number;
  readonly reach: number;
}

/** A direction `angle` from `middle`, `turn` about it. */
function aside(middle: Vec3, angle: number, turn: number): Vec3 {
  const [u, v] = tangents(middle);
  const s = Math.sin(angle), c = Math.cos(angle), a = s * Math.cos(turn), b = s * Math.sin(turn);
  return [c * middle[0] + a * u[0] + b * v[0], c * middle[1] + a * u[1] + b * v[1], c * middle[2] + a * u[2] + b * v[2]];
}

function tangents([x, y, z]: Vec3): [Vec3, Vec3] {
  const k = 1 / Math.hypot(x, y) || 0;
  const u: Vec3 = k ? [-y * k, x * k, 0] : [0, 1, 0];
  return [u, [y * u[2] - z * u[1], z * u[0] - x * u[2], x * u[1] - y * u[0]]];
}

/** The great basins, on the side that faces the parent (+x), and a few beyond. */
function makeBasins(random: (i: number, k: number) => number): Basin[] {
  // Largest first: radius in km, angle from the near side's middle, turn about it.
  const near: readonly (readonly [number, number, number])[] = [
    [620, 0.62, 2.2], [430, 0.35, 0.5], [390, 0.55, 5.6], [340, 0.95, 0.1], [300, 1.0, 2.9],
    [290, 0.75, 4.4], [240, 1.15, 5.3], [210, 0.2, 3.9], [190, 1.3, 1.2],
  ];
  const far: readonly (readonly [number, Vec3])[] = [[950, [-0.6, -0.15, -0.79]], [330, [-0.75, 0.6, 0.28]], [260, [-0.5, -0.8, 0.33]]];
  return [
    ...near.map(([km, angle, turn], i) => ({
      at: aside([1, 0, 0], angle + 0.3 * (random(i, 0) - 0.5), turn + 0.8 * (random(i, 1) - 0.5)),
      radius: km * 1000 * (0.85 + 0.3 * random(i, 2)),
      depth: 1200 + km * 2,
      flooded: true,
    })),
    ...far.map(([km, at], i) => {
      const length = Math.hypot(...at);
      return {
        at: aside([at[0] / length, at[1] / length, at[2] / length], 0.2 * random(i, 3), 7 * random(i, 4)),
        radius: km * 1000,
        depth: 1200 + km * 3.5,
        flooded: false,
      };
    }),
  ];
}

function makeYoung(random: (i: number, k: number) => number): Young[] {
  return Array.from({ length: YOUNG }, (_, i) => {
    // The first is the one with rays across the whole face.
    const z = i === 0 ? -0.68 : 2 * random(i, 5) - 1, turn = i === 0 ? -0.2 : 2 * Math.PI * random(i, 6);
    const r = Math.sqrt(1 - z * z);
    let at: Vec3 = [r * Math.cos(turn), r * Math.sin(turn), z];
    // More of the others on the near side, where they are seen.
    if (i > 0 && i < 5) at = [Math.abs(at[0]), at[1], at[2]];
    const [east, north] = tangents(at);
    const radius = i === 0 ? 43_000 : 7_000 + 30_000 * random(i, 7) ** 2;
    return { at, east, north, radius, reach: i === 0 ? 1_700_000 : radius * (8 + 12 * random(i, 8)) };
  });
}

export interface AirlessSample {
  height: number;
  /** Reflectance, linear. */
  colour: [number, number, number];
}

export class Airless {
  private readonly basins: Basin[];
  private readonly young: Young[];
  private readonly noises: Octave[];
  private readonly levels: Octave[];
  /** Value of the flood field at the edge of the maria. */
  private readonly shore: number;
  private readonly early = new Float64Array(6);
  private readonly last: AirlessSample = { height: 0, colour: [0, 0, 0] };

  constructor(private readonly body: Body) {
    const random = (i: number, k: number): number => hash(i, k, 0, body.seed) / 4294967296;
    this.basins = makeBasins(random);
    this.young = makeYoung(random);
    this.noises = Array.from({ length: NOISES }, (_, i) => makeOctave(LARGEST_NOISE / 2 ** i, hash(i, body.seed, 1, 0x4e015e)));
    this.levels = Array.from({ length: LEVELS }, (_, i) => makeOctave(LARGEST_CELL / 2 ** i, hash(i, body.seed, 2, 0x4e015e)));
    const samples = new Float64Array(4096);
    for (let i = 0; i < samples.length; i++) {
      const z = 1 - (2 * (i + 0.5)) / samples.length, r = Math.sqrt(1 - z * z);
      const dir: Vec3 = [r * Math.cos(i * 2.399963229728653), r * Math.sin(i * 2.399963229728653), z];
      this.fillEarly(dir);
      samples[i] = this.flood(dir).flood;
    }
    samples.sort();
    this.shore = samples[Math.floor(samples.length * (1 - MARE_SHARE))];
  }

  /** Writes `airless_Tile`, without its square of samples, for a tile whose centre lies in the unit direction `centre`. */
  writeTile(centre: Vec3, out: ArrayBuffer): void {
    const f32 = new Float32Array(out), i32 = new Int32Array(out), u32 = new Uint32Array(out);
    f32.set([centre[0], centre[1], centre[2], this.shore]);
    const put = (at: number, v: Vec3, w: number): void => f32.set([v[0], v[1], v[2], w], at);
    const relative = (v: Vec3): Vec3 => [v[0] - centre[0], v[1] - centre[1], v[2] - centre[2]];
    this.basins.forEach((b, i) => {
      put(BASIN_AT + i * 8, relative(b.at), b.radius);
      f32.set([b.depth, b.flooded ? 1 : 0, 0, 0], BASIN_AT + i * 8 + 4);
    });
    this.young.forEach((c, i) => {
      put(YOUNG_AT + i * 12, relative(c.at), c.radius);
      put(YOUNG_AT + i * 12 + 4, c.east, c.reach);
      put(YOUNG_AT + i * 12 + 8, c.north, 0);
    });
    const lattice = (o: Octave, at: number): void => {
      for (let c = 0; c < 3; c++) {
        const x = (centre[c] * this.body.radius) / o.wavelength + o.shift[c];
        const cell = Math.floor(x);
        i32[at + c] = cell;
        f32[at + 4 + c] = x - cell;
      }
      u32[at + 3] = o.seed;
      f32[at + 7] = o.wavelength;
    };
    this.noises.forEach((o, i) => lattice(o, NOISE_AT + i * 8));
    this.levels.forEach((o, i) => lattice(o, LEVEL_AT + i * 8));
  }

  /** Metres above the mean radius in a unit direction. */
  heightAt(dir: Vec3): number {
    return this.ground(dir).height;
  }

  private noise(i: number, x: number, y: number, z: number): number {
    return sample(this.noises[i], x, y, z);
  }

  /** airless_jagged of airless.wgsl. */
  private jagged(i: number, x: number, y: number, z: number, spacing: number): number {
    return weightOf(this.noises[i].wavelength, spacing) * this.noise(i, x, y, z) +
      0.5 * weightOf(this.noises[i + 1].wavelength, spacing) * this.noise(i + 1, x, y, z);
  }

  private fillEarly(dir: Vec3): void {
    const r = this.body.radius;
    for (let i = 0; i < 6; i++) this.early[i] = this.noise(i, dir[0] * r, dir[1] * r, dir[2] * r);
  }

  /** The flood field and what the basins add to the height; `fillEarly` first. */
  private flood(dir: Vec3): { flood: number; rise: number } {
    const e = this.early;
    const ragged = 0.2 * e[2] + 0.14 * e[3] + 0.07 * e[4] + 0.035 * e[5];
    let flood = -1, rise = 0;
    for (const b of this.basins) {
      const d = ((Math.hypot(dir[0] - b.at[0], dir[1] - b.at[1], dir[2] - b.at[2]) * this.body.radius) / b.radius) * (1 + ragged);
      if (d >= 1.8) continue;
      if (b.flooded) flood = Math.max(flood, 1 - d);
      const ring = (d - 1.1) / 0.22;
      rise += b.depth * (0.3 * Math.exp(-ring * ring) * clamp01((1.8 - d) * 2) - (1 - smoothstep(0.45, 1.15, d)));
    }
    return { flood, rise };
  }

  /**
   * The ground in a unit direction as a tile with samples `spacing` metres apart
   * holds it; all of it at 0. The result is reused by the next call.
   */
  ground(dir: Vec3, spacing = 0): AirlessSample {
    const radiusOfBody = this.body.radius;
    const px = dir[0] * radiusOfBody, py = dir[1] * radiusOfBody, pz = dir[2] * radiusOfBody;
    const { early } = this;
    this.fillEarly(dir);
    let h = 1400 * early[0] + 1100 * early[1] + 700 * early[2] + 400 * early[3];

    const basins = this.flood(dir);
    h += basins.rise;
    const mare = smoothstep(-0.015, 0.015, basins.flood - this.shore);
    h += (-1700 + 0.18 * h - h) * smoothstep(-0.14, 0.03, basins.flood - this.shore);

    let erased = 0, bright = 0, rays = 0;
    for (let i = 0; i < YOUNG; i++) {
      const crater = this.young[i];
      const fx = dir[0] - crater.at[0], fy = dir[1] - crater.at[1], fz = dir[2] - crater.at[2];
      const distance = Math.hypot(fx, fy, fz) * radiusOfBody;
      if (distance >= crater.reach) continue;
      const radius = crater.radius;
      const x = (distance / radius) * (1 + 0.08 * early[5] + 0.05 * this.noise(7, px, py, pz));
      if (x < 1.6) {
        const fall = clamp01((1.6 - x) / 0.6);
        h += weightOf(2 * radius, spacing) *
          profile(x, 2 * radius, 0.9, this.noise(8, px, py, pz), this.noise(8 + (i % 2), px, py, pz), this.jagged(10, px, py, pz, spacing));
        erased = Math.max(erased, 0.93 * clamp01((1.35 - x) / 0.35));
        bright = Math.max(bright, 0.8 * fall);
      }
      const around =
        Math.atan2(
          fx * crater.north[0] + fy * crater.north[1] + fz * crater.north[2],
          fx * crater.east[0] + fy * crater.east[1] + fz * crater.east[2],
        ) * 0.15915494 + 0.5;
      let streak = 0;
      for (let k = 0; k < 2; k++) {
        const count = k === 1 ? 113 : 37;
        const turn = around * count + 0.6 * early[5];
        const at = Math.floor(turn);
        const t = smoothstep(0, 1, turn - at);
        const a = hash((at + count) % count, i, k, 0x52415953);
        const b = hash((at + 1 + count) % count, i, k, 0x52415953);
        const strength = mix(a & 1023, b & 1023, t) / 1023;
        const reach = crater.reach * (0.15 + (0.85 * mix((a >>> 10) & 1023, (b >>> 10) & 1023, t)) / 1023);
        streak = Math.max(streak, clamp01(strength * 2.6 - 1.5) * clamp01(1 - distance / reach));
      }
      streak *= clamp01(0.75 + 0.9 * early[5] + 0.7 * this.noise(7, px, py, pz));
      const halo = clamp01(1 - (x - 1) / 2.5);
      rays = Math.max(rays, streak * smoothstep(1.2, 3, x), x >= 1 ? 0.45 * halo * halo : 0);
    }

    let tone = 0;
    for (let i = LEVEL_NOISE; i < 6; i++) tone += 0.07 * early[i];

    for (let k = 0; k < LEVELS; k++) {
      const o = this.levels[k];
      const size = o.wavelength;
      if (0.44 * size <= 2 * spacing) break;
      const index = k + LEVEL_NOISE;
      const n = index < 6 ? early[index] : this.noise(index, px, py, pz);
      const wavelength = this.noises[index].wavelength;
      const weight = weightOf(wavelength, spacing);
      const rough =
        mix(mix(0.026, 0.005, mare), 0.035, 1 - smoothstep(3, 100, wavelength)) * (1 - 0.45 * smoothstep(8000, 60000, wavelength));
      h += weight * (rough * wavelength) * n;
      if (index >= 6) tone += (0.025 + 0.025 * (1 - smoothstep(2, 60, wavelength))) * weight * n;

      const qx = px / size + o.shift[0] - 0.5, qy = py / size + o.shift[1] - 0.5, qz = pz / size + o.shift[2] - 0.5;
      const bx = Math.floor(qx), by = Math.floor(qy), bz = Math.floor(qz);
      let wiped = erased;
      // Eight cells: two craters to each, in the small ones also a pit, in the smallest a stone.
      const each = size < 40 ? 4 : size < 200 ? 3 : 2;
      for (let j = 0; j < 8 * each; j++) {
        const cell = Math.floor(j / each), second = j % each;
        const cx = bx + (cell & 1), cy = by + ((cell >> 1) & 1), cz = bz + (cell >> 2);
        const seed = o.seed ^ Math.imul(second, 0x632be5ab);
        const a = hash(cx, cy, cz, seed);
        const vx = (qx + 0.5 - cx - ((a & 1023) + 0.5) / 1024) * size;
        const vy = (qy + 0.5 - cy - (((a >>> 10) & 1023) + 0.5) / 1024) * size;
        const vz = (qz + 0.5 - cz - (((a >>> 20) & 1023) + 0.5) / 1024) * size;
        const radial = vx * dir[0] + vy * dir[1] + vz * dir[2];
        const across = vx * vx + vy * vy + vz * vz - radial * radial;
        if (across >= 0.16 * size * size) continue;
        const lift = (across * 0.5) / radiusOfBody - radial;
        const inside = clamp01((0.3 - Math.abs(lift) / size) * 10);
        if (inside <= 0) continue;
        const b = hash(cx, cy, cz, seed ^ 0x9e3779b9);
        if (second === 3) {
          const share = (b & 1023) / 1023;
          const stone = size * (0.035 + 0.09 * share * share * share * share);
          const x = (Math.sqrt(Math.max(across, 0)) / stone) * (1 + 0.3 * Math.min(Math.max(n, -1), 1));
          if (x >= 1 || (b & 0x100000) === 0) continue;
          const w = inside * weightOf(3 * stone, spacing);
          h += w * 0.7 * stone * (1 - x * x);
          bright = Math.max(bright, w * clamp01(3 * (1 - x)));
          continue;
        }
        const radius = ((second === 2 ? 0.055 : 0.11) * size) / Math.sqrt(1 - (0.75 * (b & 1023)) / 1024);
        const x = (Math.sqrt(Math.max(across, 0)) / radius) * (1 + 0.12 * Math.min(Math.max(n, -1), 1));
        if (x >= 1.6) continue;
        const age = ((b >>> 10) & 1023) / 1023;
        const buried = mare * clamp01((mix(0.65, 0.86, smoothstep(200, 3000, radius)) - age) * 8);
        const keep = inside * (1 - buried) * clamp01(1 + 6 * (age - erased));
        if (keep <= 0) continue;
        const fresh = mix(mix(0.45, 0.16, smoothstep(4, 400, radius)), 1, age * age * age);
        const w = keep * weightOf(2 * radius, spacing);
        const broken = radius > 5500 ? this.noise(index + 2, px, py, pz) : 0;
        const jagged = radius > 1500 ? this.jagged(index + 3, px, py, pz, spacing) : 0;
        h += w * profile(x, 2 * radius, fresh, 0.8 * n, broken, jagged);
        wiped = Math.max(wiped, keep * clamp01((1.35 - x) / 0.35) * age);
        const young = clamp01((age - 0.84) / 0.16);
        bright = Math.max(bright, w * young * clamp01((1.6 - x) / 0.8));
      }
      erased = wiped;
    }

    const flow = smoothstep(-0.25, 0.25, early[2] + 0.5 * early[4]);
    let albedo = mix(0.152 * (1 + 0.16 * early[2] + 0.14 * early[3]), 0.064 + 0.018 * flow + 0.012 * early[1] + 0.012 * early[3], mare);
    albedo *= 1 + tone;
    albedo += 0.075 * bright + rays * (0.12 + 0.05 * this.noise(9, px, py, pz));
    albedo = Math.min(Math.max(albedo, 0.05), 0.3);

    const out = this.last;
    out.height = Math.min(Math.max(h, this.body.minHeight), this.body.maxHeight);
    out.colour[0] = albedo * mix(1.035, 0.975, mare);
    out.colour[1] = albedo * mix(0.995, 0.998, mare);
    out.colour[2] = albedo * mix(0.945, 1.045, mare);
    return out;
  }
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const weightOf = (wavelength: number, spacing: number): number => clamp01((wavelength / (2 * spacing) - 1) / 0.3);

/** airless_profile of airless.wgsl. */
function profile(x: number, diameter: number, fresh: number, grain: number, broken: number, jagged: number): number {
  const complex = smoothstep(11000, 19000, diameter);
  const km = diameter * 0.001;
  const full = mix(0.2 * diameter, 1044 * km ** 0.301, complex);
  const depth = fresh * full;
  const rim = fresh * mix(0.036 * diameter, 236 * km ** 0.399, complex);
  const rugged = 0.07 * (0.6 + 0.4 * fresh) * full * jagged * clamp01((x - 0.35) * 4) * clamp01((1.5 - x) * 2.5);
  if (x >= 1) {
    const fall = clamp01((1.6 - x) / 0.6);
    return rim * fall * fall * fall * (1 + (grain + broken) * clamp01((x - 1) * 6)) + rugged;
  }
  const bowl = rim - depth * (1 - x * x);
  if (complex <= 0) return bowl + rugged;
  const t = clamp01((x - 0.58) / 0.42 + 0.65 * broken * clamp01((1 - x) * 5));
  const step = t * 3;
  const terraces = (Math.floor(step) + smoothstep(0.2, 0.9, step - Math.floor(step))) / 3;
  const wall = mix(t * t, terraces, 0.35 + 0.4 * fresh);
  const peak = clamp01(1 - x / 0.27 + 0.9 * broken);
  const level = rim - depth * (1 - wall) + depth * (0.3 * peak * peak + 0.06 * broken * clamp01((1 - x) * 5));
  return mix(bowl, level, complex) + rugged;
}

/**
 * The land of `body` as the walker, the camera and the simulators ask for it,
 * with painted heights. It has no water, roads or sand.
 */
export class AirlessField implements GroundField {
  private readonly land: Airless;
  readonly pond = 0;
  readonly sand = 0;
  readonly wash = 0;

  constructor(readonly body: Body, public paint?: PaintStore) {
    this.land = new Airless(body);
  }

  heightAt(dir: Vec3): number {
    const height = this.land.heightAt(dir);
    const paint = this.paint?.at(dir);
    if (!paint) return height;
    return Math.min(Math.max(height * (1 - paint[CALM]) + paint[HEIGHT], this.body.minHeight), this.body.maxHeight);
  }

  baseHeightAt(dir: Vec3): number {
    return this.heightAt(dir);
  }

  waterAt(): number {
    return -Infinity;
  }

  deckAt(): number {
    return -Infinity;
  }

  edges(): GroundEdges {
    return { water: Infinity, road: Infinity, deck: Infinity };
  }

  pondAt(): number {
    return 0;
  }
}
