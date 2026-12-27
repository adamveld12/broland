/**
 * The land of a world without air: the great basins with their maria and the
 * large young craters with rays, on top of what every bare world has. Mirrors airless.wgsl.
 */
import type { Body } from "../bodies/body.ts";
import type { Vec3 } from "../contracts.ts";
import { clamp01, EARLY, Land, mix, profile, weightOf, type Own } from "./bare.ts";
import { smoothstep } from "./biomes.ts";
import shader from "./airless.wgsl" with { type: "text" };
import { hash } from "./noise.ts";

const BASINS = 12;
const YOUNG = 8;
/** Share of the sphere under maria. */
const MARE_SHARE = 0.16;

const YOUNG_AT = BASINS * 8;
const SHORE_AT = YOUNG_AT + YOUNG * 12;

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

export class Airless extends Land {
  readonly own: Own = { shader, words: SHORE_AT + 4 };
  private readonly basins: Basin[];
  private readonly young: Young[];
  /** Value of the flood field at the edge of the maria. */
  private readonly shore: number;

  constructor(body: Body) {
    super(body);
    const random = (i: number, k: number): number => hash(i, k, 0, body.seed) / 4294967296;
    this.basins = makeBasins(random);
    this.young = makeYoung(random);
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

  protected writeOwn(centre: Vec3, f32: Float32Array, at: number): void {
    const put = (i: number, v: Vec3, w: number): void => f32.set([v[0], v[1], v[2], w], at + i);
    const relative = (v: Vec3): Vec3 => [v[0] - centre[0], v[1] - centre[1], v[2] - centre[2]];
    this.basins.forEach((b, i) => {
      put(i * 8, relative(b.at), b.radius);
      f32.set([b.depth, b.flooded ? 1 : 0, 0, 0], at + i * 8 + 4);
    });
    this.young.forEach((c, i) => {
      put(YOUNG_AT + i * 12, relative(c.at), c.radius);
      put(YOUNG_AT + i * 12 + 4, c.east, c.reach);
      put(YOUNG_AT + i * 12 + 8, c.north, 0);
    });
    f32[at + SHORE_AT] = this.shore;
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

  protected kept(): number {
    return 1;
  }

  protected start(dir: Vec3, px: number, py: number, pz: number, spacing: number): void {
    const radiusOfBody = this.body.radius;
    const { early, state } = this;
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
    for (let i = 4; i < EARLY; i++) tone += 0.07 * early[i];

    const flow = smoothstep(-0.25, 0.25, early[2] + 0.5 * early[4]);
    state.height = h;
    state.tone = tone;
    state.erased = erased;
    state.bright = bright;
    state.rays = rays * (0.12 + 0.05 * this.noise(9, px, py, pz));
    state.smooth = mare;
    state.base = mix(0.152 * (1 + 0.16 * early[2] + 0.14 * early[3]), 0.064 + 0.018 * flow + 0.012 * early[1] + 0.012 * early[3], mare);
  }

  protected tint(_dir: Vec3, _px: number, _py: number, _pz: number, out: [number, number, number]): void {
    const { tone, bright, rays, smooth, base } = this.state;
    const albedo = Math.min(Math.max(base * (1 + tone) + (0.075 * bright + rays), 0.05), 0.3);
    out[0] = albedo * mix(1.035, 0.975, smooth);
    out[1] = albedo * mix(0.995, 0.998, smooth);
    out[2] = albedo * mix(0.945, 1.045, smooth);
  }
}
