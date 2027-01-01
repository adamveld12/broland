/**
 * What the ground of any world without a sea or life is made of: noise from
 * 1600 km down and craters from 250 km down to 25 cm, on a small world from about its own size down. A world's own large
 * features come from the `Land` that extends this. `ground` mirrors bare_ground in
 * bare.wgsl, formula for formula, so that what is walked on is what is drawn.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { CALM, HEIGHT } from "../paint/channels.ts";
import type { PaintStore } from "../paint/store.ts";
import type { GroundEdges } from "../vector/snapshot.ts";
import { smoothstep } from "./biomes.ts";
import shader from "./bare.wgsl" with { type: "text" };
import { hash, makeOctave, sample, type Octave } from "./noise.ts";
import type { GroundField } from "./terrain.ts";
import terrainShader from "./terrain.wgsl" with { type: "text" };

const NOISES = 24;
const LEVELS = 20;
const LEVEL_NOISE = 4;
const LARGEST_NOISE = 1_600_000;
const LARGEST_CELL = 560_000;
/** Which of a small cell's four is its stone. */
const STONE = 3;
/** The largest noises, which `start` and the largest craters share. */
export const EARLY = 6;

/** Words of `bare_Tile` before what is a world's own, and of a lattice. */
const OWN_AT = 16;
const OCTAVE = 8;

/** The shader of a world's ground, with the hash and gradient helpers it shares with terrain.wgsl. Put `bodyWgsl` before it. */
export const bareCode = ({ body, own, crowd, depth, mound, hold, skipped }: Land): string =>
  `const bare_MIN_HEIGHT = ${body.minHeight.toFixed(1)};\nconst bare_MAX_HEIGHT = ${body.maxHeight.toFixed(1)};\n` +
  `const bare_NOISES = ${NOISES - skipped};\nconst bare_LEVELS = ${LEVELS - skipped};\nconst bare_LARGEST_CELL = ${(LARGEST_CELL / 2 ** skipped).toFixed(1)};\n` +
  terrainShader.slice(terrainShader.indexOf("fn hash("), terrainShader.indexOf("fn noise(")) +
  `const land_CROWD = ${crowd}u;\nconst land_DEPTH = ${depth.toFixed(4)};\nconst land_MOUND = ${mound.toFixed(4)};\nconst land_HOLD = ${hold.toFixed(1)};\n` + shader + own.shader;

/** Bytes of `bare_Tile`. */
export const tileBytes = ({ own, skipped }: Land): number => (OWN_AT + own.words + (NOISES + LEVELS - 2 * skipped) * OCTAVE) * 4;

export interface BareSample {
  height: number;
  /** Reflectance, linear. */
  colour: [number, number, number];
}

/** What a world adds: its part of the shader, and of the uniform there in words, a multiple of 4. */
export interface Own {
  readonly shader: string;
  readonly words: number;
}

/** bare_State: what the steps of the ground add up, coarse to fine. */
export interface State {
  height: number;
  tone: number;
  /** Age of what has wiped the ground here since. */
  erased: number;
  bright: number;
  rays: number;
  smooth: number;
  base: number;
  /** Factor on the small roughness, and share of the stones that lie here. */
  rough: number;
  stony: number;
}

export abstract class Land {
  abstract readonly own: Own;
  /** The largest noises and craters that are left out, as the body is too small for them: the first noise is two to four radii long. */
  readonly skipped: number;
  private readonly noises: Octave[];
  private readonly levels: Octave[];
  protected readonly early = new Float64Array(EARLY);
  protected readonly state: State = { height: 0, tone: 0, erased: 0, bright: 0, rays: 0, smooth: 0, base: 0, rough: 1, stony: 1 };
  private readonly last: BareSample = { height: 0, colour: [0, 0, 0] };

  /** Of the last ground asked for: shares under ice and under dunes. */
  icy = 0;
  sandy = 0;

  constructor(readonly body: Body) {
    const skipped = (this.skipped = Math.max(0, Math.floor(Math.log2(LARGEST_NOISE / body.radius)) - 1));
    const octaves = (count: number, largest: number, kind: number): Octave[] =>
      Array.from({ length: count - skipped }, (_, i) => makeOctave(largest / 2 ** (i + skipped), hash(i, body.seed, kind, 0x4e015e)));
    this.noises = octaves(NOISES, LARGEST_NOISE, 1);
    this.levels = octaves(LEVELS, LARGEST_CELL, 2);
  }

  /** Writes the state before the craters: the relief of the noise and the world's large features. `fillEarly` has been called. */
  protected abstract start(dir: Vec3, px: number, py: number, pz: number, spacing: number): void;
  /** The colour of the finished state. */
  protected abstract tint(dir: Vec3, px: number, py: number, pz: number, out: [number, number, number]): void;
  /** Large craters in a cell beyond the usual two, and how deep all are against the Moon's. */
  readonly crowd: number = 0;
  readonly depth: number = 1;
  /** Size of the mounds that stand for the stones, against the stones. */
  readonly mound: number = 1;
  /** Metres between vertices up to which the large features are worked out at them alone, being smooth between. */
  readonly hold: number = 1e6;
  /** Share of a crater that weather has left. */
  protected abstract kept(radius: number, age: number): number;
  /** Writes the world's own part of a tile's uniform, from word `at` on. */
  protected abstract writeOwn(centre: Vec3, floats: Float32Array, at: number): void;

  /** Writes `bare_Tile`, without its square of samples, for a tile whose centre lies in the unit direction `centre`. */
  writeTile(centre: Vec3, out: ArrayBuffer): void {
    const f32 = new Float32Array(out), i32 = new Int32Array(out), u32 = new Uint32Array(out);
    f32.set(centre);
    this.writeOwn(centre, f32, OWN_AT);
    [...this.noises, ...this.levels].forEach((o, i) => {
      const at = OWN_AT + this.own.words + i * OCTAVE;
      for (let c = 0; c < 3; c++) {
        const x = (centre[c] * this.body.radius) / o.wavelength + o.shift[c];
        const cell = Math.floor(x);
        i32[at + c] = cell;
        f32[at + 4 + c] = x - cell;
      }
      u32[at + 3] = o.seed;
      f32[at + 7] = o.wavelength;
    });
  }

  /** Metres above the mean radius in a unit direction. */
  heightAt(dir: Vec3): number {
    return this.ground(dir).height;
  }

  protected noise(i: number, x: number, y: number, z: number): number {
    return sample(this.noises[i], x, y, z);
  }

  /** The noise's share at a sample spacing. */
  protected weight(i: number, spacing: number): number {
    return weightOf(this.noises[i].wavelength, spacing);
  }

  /** A coordinate in the noise's lattice, in cells. */
  protected lattice(i: number, axis: 0 | 1 | 2, metres: number): number {
    const { wavelength, shift } = this.noises[i];
    return metres / wavelength + shift[axis];
  }

  /** bare_jagged of bare.wgsl. */
  protected jagged(i: number, x: number, y: number, z: number, spacing: number): number {
    return weightOf(this.noises[i].wavelength, spacing) * this.noise(i, x, y, z) +
      0.5 * weightOf(this.noises[i + 1].wavelength, spacing) * this.noise(i + 1, x, y, z);
  }

  protected fillEarly(dir: Vec3): void {
    const r = this.body.radius;
    for (let i = 0; i < EARLY; i++) this.early[i] = this.noise(i, dir[0] * r, dir[1] * r, dir[2] * r);
  }

  /**
   * The ground in a unit direction as a tile with samples `spacing` metres apart
   * holds it; all of it at 0. The result is reused by the next call.
   */
  ground(dir: Vec3, spacing = 0): BareSample {
    const radiusOfBody = this.body.radius;
    const px = dir[0] * radiusOfBody, py = dir[1] * radiusOfBody, pz = dir[2] * radiusOfBody;
    this.fillEarly(dir);
    this.start(dir, px, py, pz, spacing);
    this.craters(dir, px, py, pz, spacing);
    const { last } = this;
    last.height = Math.min(Math.max(this.state.height, this.body.minHeight), this.body.maxHeight);
    this.tint(dir, px, py, pz, last.colour);
    return last;
  }

  /**
   * The stone of crater level `level` in a cell of its lattice, where there may be
   * one: the direction to it, its radius and a random number of its own. Returns null for none.
   */
  stoneIn(level: number, x: number, y: number, z: number): { readonly dir: Vec3; readonly radius: number; readonly roll: number } | null {
    const { wavelength: size, shift, seed: own } = this.levels[level];
    const seed = own ^ Math.imul(STONE, 0x632be5ab);
    const b = hash(x, y, z, seed ^ 0x9e3779b9);
    if ((b & 0x100000) === 0) return null;
    const a = hash(x, y, z, seed);
    const at = (cell: number, axis: 0 | 1 | 2): number => (cell + (((a >>> (10 * axis)) & 1023) + 0.5) / 1024 - shift[axis]) * size;
    const px = at(x, 0), py = at(y, 1), pz = at(z, 2), out = Math.hypot(px, py, pz);
    if (Math.abs(out - this.body.radius) > 0.25 * size) return null;
    const share = (b & 1023) / 1023;
    return { dir: [px / out, py / out, pz / out], radius: size * (0.035 + 0.09 * share ** 4), roll: b };
  }

  /** Whether a stone with this number lies on the ground last asked for. */
  bears(roll: number): boolean {
    const { stony } = this.state;
    return (stony - ((roll >>> 21) & 1023) / 1023) * 8 + stony > 0.5;
  }

  /** The levels that have stones, and the size of their cells and where their lattice starts. */
  get stony(): readonly { readonly level: number; readonly size: number; readonly shift: Vec3 }[] {
    return this.levels.flatMap(({ wavelength: size, shift }, level) => (size < 40 ? [{ level, size, shift }] : []));
  }

  /** bare_craters of bare.wgsl. */
  private craters(dir: Vec3, px: number, py: number, pz: number, spacing: number): void {
    const { early, state: s, body: { radius: radiusOfBody } } = this;
    const mare = s.smooth;
    let h = s.height, { tone, erased, bright } = s;
    for (let k = 0; k < this.levels.length; k++) {
      const o = this.levels[k];
      const size = o.wavelength;
      if (0.44 * size <= 2 * spacing) break;
      const index = k + LEVEL_NOISE;
      const n = index < EARLY ? early[index] : this.noise(index, px, py, pz);
      const wavelength = this.noises[index].wavelength;
      const weight = weightOf(wavelength, spacing);
      const rough =
        mix(mix(0.026, 0.005, mare), 0.035, 1 - smoothstep(3, 100, wavelength)) * (1 - 0.45 * smoothstep(8000, 60000, wavelength));
      h += weight * (rough * wavelength) * n * mix(s.rough, 1, smoothstep(50, 400, wavelength));
      if (index >= EARLY) tone += (0.025 + 0.025 * (1 - smoothstep(2, 60, wavelength))) * weight * n;

      const qx = px / size + o.shift[0] - 0.5, qy = py / size + o.shift[1] - 0.5, qz = pz / size + o.shift[2] - 0.5;
      const bx = Math.floor(qx), by = Math.floor(qy), bz = Math.floor(qz);
      let wiped = erased;
      // Eight cells: two craters to each, in the small ones also a pit, in the smallest a stone.
      const each = size < 40 ? 4 : size < 200 ? 3 : size > 15_000 ? 2 + this.crowd : 2;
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
        if (second === STONE && size < 40) {
          const share = (b & 1023) / 1023;
          const stone = size * (0.035 + 0.09 * share * share * share * share) * this.mound;
          const x = (Math.sqrt(Math.max(across, 0)) / stone) * (1 + 0.3 * Math.min(Math.max(n, -1), 1));
          if (x >= 1 || (b & 0x100000) === 0) continue;
          const w = inside * weightOf(3 * stone, spacing) * clamp01((s.stony - ((b >>> 21) & 1023) / 1023) * 8 + s.stony);
          h += w * 0.7 * stone * (1 - x * x);
          bright = Math.max(bright, w * clamp01(3 * (1 - x)));
          continue;
        }
        const radius = ((second === 2 && size < 200 ? 0.055 : 0.11) * size) / Math.sqrt(1 - (0.75 * (b & 1023)) / 1024);
        const x = (Math.sqrt(Math.max(across, 0)) / radius) * (1 + 0.12 * Math.min(Math.max(n, -1), 1));
        if (x >= 1.6) continue;
        const age = ((b >>> 10) & 1023) / 1023;
        const buried = mare * clamp01((mix(0.65, 0.86, smoothstep(200, 3000, radius)) - age) * 8);
        const keep = inside * (1 - buried) * this.kept(radius, age) * clamp01(1 + 6 * (age - erased));
        if (keep <= 0) continue;
        const fresh = mix(mix(0.45, 0.16, smoothstep(4, 400, radius)), 1, age * age * age);
        const w = keep * weightOf(2 * radius, spacing);
        const broken = radius > 5500 ? this.noise(index + 2, px, py, pz) : 0;
        const jagged = radius > 1500 ? this.jagged(index + 3, px, py, pz, spacing) : 0;
        h += w * profile(x, 2 * radius, fresh * this.depth, 0.8 * n, broken, jagged);
        wiped = Math.max(wiped, keep * clamp01((1.35 - x) / 0.35) * age);
        const young = clamp01((age - 0.84) / 0.16);
        bright = Math.max(bright, w * young * clamp01((1.6 - x) / 0.8));
      }
      erased = wiped;
    }
    s.height = h;
    s.tone = tone;
    s.erased = erased;
    s.bright = bright;
  }
}

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const weightOf = (wavelength: number, spacing: number): number => clamp01((wavelength / (2 * spacing) - 1) / 0.3);

/** bare_profile of bare.wgsl. */
export function profile(x: number, diameter: number, fresh: number, grain: number, broken: number, jagged: number): number {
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
 * The land of a world as the walker, the camera and the simulators ask for it,
 * with painted heights. It has no water or roads.
 */
export class BareField implements GroundField {
  readonly pond = 0;
  readonly sand = 0;
  readonly wash = 0;

  constructor(private readonly land: Land, public paint?: PaintStore) {}

  get body(): Body {
    return this.land.body;
  }

  /** No stones: the bare worlds draw no close blocks. */
  readonly stoneHeight = 0;
  readonly stoneRidged = 0;

  smoothHeightAt(dir: Vec3): number {
    return this.heightAt(dir);
  }

  stonesAt(_dir: Vec3, _h: number, _height: number, _ridged: number): number {
    return 0;
  }

  heightAt(dir: Vec3): number {
    const height = this.land.heightAt(dir);
    const paint = this.paint?.at(dir);
    if (!paint) return height;
    return Math.min(Math.max(height * (1 - paint[CALM]) + paint[HEIGHT], this.land.body.minHeight), this.land.body.maxHeight);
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
    return { water: Infinity, road: Infinity, roadway: Infinity, deck: Infinity, building: Infinity, trees: 1, plot: -1 };
  }

  pondAt(): number {
    return 0;
  }
}
