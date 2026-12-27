/**
 * The land of a moon too small to be round: its smooth ellipsoid, great craters,
 * the grooves that run out from one of them, and how deep dust has filled the rest.
 * Where they lie is data; the ground between comes from the body's seed.
 * Mirrors moonlet.wgsl, formula for formula.
 */
import type { Body } from "../bodies/body.ts";
import { levelHeight } from "../bodies/shape.ts";
import type { Vec3 } from "../contracts.ts";
import type { Colour } from "../sky/air.ts";
import { clamp01, EARLY, Land, mix, profile, weightOf, type Own } from "./bare.ts";
import { smoothstep } from "./biomes.ts";
import shader from "./moonlet.wgsl" with { type: "text" };
import { hash } from "./noise.ts";

/** A round place: degrees north and east, and metres. */
interface Round {
  readonly lat: number;
  readonly lon: number;
  readonly radius: number;
}

export interface MoonletLand {
  /** How far the land rises and falls about the smooth shape between the great craters, m. */
  readonly uneven: number;
  /** Share to which dust has filled the craters and smoothed the ground. */
  readonly dust: number;
  /** Largest first; `radius` is the rim's. */
  readonly craters: readonly (Round & { readonly depth: number })[];
  /** Sets of parallel grooves, that many each way out from the first crater. */
  readonly grooves: { readonly sets: number; readonly each: number };
  /** Paler ground, thrown out by the first crater. */
  readonly pale: Round;
  readonly colours: { readonly dust: Colour; readonly pale: Colour };
}

/** How rough the walls of the great craters are, against those of a round world. */
const RUGGED = 0.4;
/** Grooves are drawn within these, m: half the width, depth and length. */
const HALF = [55, 110] as const;
const DEEP = [10, 22] as const;
const LONG = [5_000, 14_000] as const;
/** Metres between two of a set. */
const APART = 520;

const DEG = Math.PI / 180;
const direction = ({ lat, lon }: Round): Vec3 => [Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG)];
const away = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

interface Crater {
  readonly at: Vec3;
  /** On the ball that the ground's lattices lie on. */
  readonly radius: number;
  readonly fresh: number;
  /** The noise that ruffles its rim and walls. */
  readonly noise: number;
}

interface Groove {
  /** Normal of its plane, and how far that lies from the centre, unit sphere. */
  readonly side: Vec3;
  readonly off: number;
  /** The way it runs, at right angles to where it comes from. */
  readonly along: Vec3;
  readonly half: number;
  readonly depth: number;
  /** Metres from the middle of the first crater. */
  readonly start: number;
  readonly end: number;
}

export class Moonlet extends Land {
  readonly own: Own;
  private readonly great: Crater[];
  private readonly grooves: Groove[] = [];
  private readonly pale: Vec3;
  override readonly depth: number;
  // Rims and grooves are sharp.
  override readonly hold = 10;

  constructor(body: Body, private readonly data: MoonletLand) {
    super(body);
    this.depth = 1 - 0.5 * data.dust;
    this.pale = direction(data.pale);
    this.great = data.craters.map((crater) => {
      const at = direction(crater);
      return {
        at,
        radius: (crater.radius * body.radius) / (body.radius + levelHeight(body, at)),
        fresh: crater.depth / (0.4 * crater.radius),
        noise: Math.max(0, Math.round(Math.log2(1_600_000 / (0.35 * crater.radius))) - this.skipped),
      };
    });
    const [first] = this.great;
    const { sets, each } = data.grooves;
    const [x, y, z] = first.at, flat = Math.hypot(x, y);
    const east: Vec3 = [-y / flat, x / flat, 0], north: Vec3 = [(-z * x) / flat, (-z * y) / flat, flat];
    for (let i = 0; i < sets * each; i++) {
      const set = Math.floor(i / each);
      const random = (n: number, k: number): number => hash(n, k, 0, body.seed ^ 0x67726f) / 4294967296;
      const turn = ((set + 0.7 * random(set, 9)) / sets) * 2 * Math.PI, c = Math.cos(turn), s = Math.sin(turn);
      const start = data.craters[0].radius * (1 + 0.35 * random(i, 0));
      this.grooves.push({
        side: [c * north[0] - s * east[0], c * north[1] - s * east[1], c * north[2] - s * east[2]],
        off: (((i % each) - (each - 1) / 2 + 0.6 * (random(i, 1) - 0.5)) * APART) / body.radius,
        along: [s * north[0] + c * east[0], s * north[1] + c * east[1], s * north[2] + c * east[2]],
        half: mix(...HALF, random(i, 2)),
        depth: mix(...DEEP, random(i, 3)),
        start,
        end: start + mix(...LONG, random(i, 4)),
      });
    }
    const vector = (colour: Colour): string => `vec3f(${colour.join(", ")})`;
    this.own = {
      // An array needs a length, so a moon without grooves holds one of no depth.
      shader: `const moonlet_CRATERS = ${this.great.length};\nconst moonlet_GROOVES = ${Math.max(this.grooves.length, 1)};\n` +
        `const moonlet_UNEVEN = ${data.uneven.toFixed(1)};\nconst moonlet_DUST = ${data.dust.toFixed(3)};\nconst moonlet_RUGGED = ${(RUGGED * (1 - data.dust)).toFixed(4)};\n` +
        `const moonlet_COLOUR = ${vector(data.colours.dust)};\nconst moonlet_PALE = ${vector(data.colours.pale)};\n${shader}`,
      words: 4 * (3 + 2 * this.great.length + 3 * Math.max(this.grooves.length, 1)),
    };
  }

  protected writeOwn(c: Vec3, f32: Float32Array, at: number): void {
    const put = (v: Vec3, w: number): void => {
      f32.set(v, at);
      f32[at + 3] = w;
      at += 4;
    };
    const relative = (v: Vec3): Vec3 => [v[0] - c[0], v[1] - c[1], v[2] - c[2]];
    put(this.great[0].at, levelHeight(this.body, c));
    put(relative(this.great[0].at), 0);
    put(relative(this.pale), this.data.pale.radius);
    for (const { at: middle, radius, fresh, noise } of this.great) {
      put(relative(middle), radius);
      put([fresh, noise, 0], 0);
    }
    if (this.grooves.length === 0) f32.fill(0, at, at + 12);
    for (const { side, off, along, half, depth, start, end } of this.grooves) {
      put(side, dot(side, c) - off);
      put(along, half);
      put([depth, start, end], 0);
    }
  }

  protected kept(): number {
    return 1;
  }

  protected start(dir: Vec3, px: number, py: number, pz: number, spacing: number): void {
    const { data, early: e, state, body } = this;
    const R = body.radius;
    let h = levelHeight(body, dir) + data.uneven * (e[0] + 0.6 * e[1] + 0.35 * e[2] + 0.2 * e[3]);

    let erased = 0, dark = 0;
    for (const crater of this.great) {
      const distance = away(dir, crater.at) * R;
      if (distance >= 1.8 * crater.radius) continue;
      const x = (distance / crater.radius) * (1 + (1 - data.dust) * (0.08 * e[4] + 0.06 * e[5]));
      if (x >= 1.6) continue;
      const w = weightOf(2 * crater.radius, spacing);
      h += w * profile(x, 2 * crater.radius, crater.fresh, this.noise(crater.noise, px, py, pz), 0, RUGGED * (1 - data.dust) * this.jagged(crater.noise, px, py, pz, spacing));
      const inside = w * clamp01((1.35 - x) / 0.35);
      erased = Math.max(erased, 0.75 * inside);
      dark = Math.max(dark, w * clamp01((0.9 - x) / 0.4));
    }

    let dig = 0;
    const [first] = this.great;
    const beads = 0.75 + 0.7 * this.noise(EARLY + 1, px, py, pz);
    for (const groove of this.grooves) {
      const across = Math.abs(dot(dir, groove.side) - groove.off) * R / groove.half;
      if (across >= 1) continue;
      const out = Math.atan2(dot(dir, groove.along), dot(dir, first.at)) * R;
      const share = smoothstep(groove.start, groove.start + 700, out) * (1 - smoothstep(groove.end - 2500, groove.end, out));
      const cut = 1 - across * across;
      dig = Math.max(dig, weightOf(2 * groove.half, spacing) * groove.depth * share * cut * cut);
    }
    h -= dig * beads;

    const ragged = 0.5 * e[2] + 0.4 * e[3] + 0.3 * e[4] + 0.2 * e[5];
    const stones = smoothstep(-0.12, 0.3, this.noise(EARLY + 2, px, py, pz) + 0.7 * this.noise(EARLY + 4, px, py, pz));
    state.height = h;
    state.tone = 0.09 * e[3] + 0.07 * e[4] + 0.07 * e[5] - 0.14 * dark;
    state.erased = erased;
    state.bright = 0;
    state.rays = 1 - smoothstep(0.35, 1.15, (away(dir, this.pale) * R) / data.pale.radius + ragged);
    state.smooth = data.dust;
    state.base = 1;
    state.rough = 1 - 0.5 * data.dust;
    state.stony = (0.12 + 0.6 * stones) * (1 - 0.6 * data.dust);
  }

  protected tint(_dir: Vec3, _px: number, _py: number, _pz: number, out: [number, number, number]): void {
    const { tone, bright, rays } = this.state;
    const { dust, pale } = this.data.colours;
    for (let i = 0; i < 3; i++) out[i] = mix(dust[i], pale[i], rays) * (1 + tone + 0.3 * bright);
  }
}
